const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const previous=require.extensions['.ts'];
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021,experimentalDecorators:true,esModuleInterop:true},fileName:filename}).outputText,filename);
const {BackgroundWork}=require(path.join(__dirname,'../src/app/modules/notifications/background-work.ts'));
if(previous)require.extensions['.ts']=previous;else delete require.extensions['.ts'];

function fixture(channels=['email','sms']){
 const jobs=new Map(),sent=[];let reminderFlag=false;
 const tx={query:async(sql,args)=>{
  if(sql.includes('SELECT b.booker_email')&&reminderFlag)return [];
  if(sql.includes('SELECT booker_email')||sql.includes('SELECT b.booker_email'))return [{booker_email:'LEAD@EXAMPLE.INVALID',booker_phone:'+16045550123',booking_number:'BOOK-1'}];
  if(sql.includes('SELECT phone,email'))return [
   {email:'lead@example.invalid',phone:'604-555-0123'},
   {email:'companion@example.invalid',phone:'+16045550124'},
   {email:null,phone:'6045550124'},
  ];
  if(sql.includes('INSERT INTO hyper_core_outbox')){
   assert(sql.includes('ON DUPLICATE KEY UPDATE'));if(!jobs.has(args[0]))jobs.set(args[0],JSON.parse(args[1]));return {};
  }
  if(sql.includes('UPDATE shuttle_bookings'))reminderFlag=true;
  return [];
 }};
 const db={transaction:async(isolation,work)=>work(tx)};
 const provider={send:async(message,key)=>{if(message.recipient==='companion@example.invalid')throw new Error('Recipient unavailable');sent.push(message);}};
 const work=new BackgroundWork(db,provider,{}, {enabled:true,short:120},false,channels);
 return {work,jobs,sent,flag:()=>reminderFlag};
}
test('booking notices fan out to booker and passengers and deduplicate shared contacts',async()=>{
 const {work,jobs,sent}=fixture();
 await work.run('booking-notice',{bookingId:'1',status:'confirmed'},'booking-status:1:1');
 assert.equal(jobs.size,4);assert.equal(sent.length,0);
 assert.deepEqual([...jobs.values()].map(value=>value.recipient).sort(),['+16045550123','+16045550124','companion@example.invalid','lead@example.invalid']);
 for(const key of jobs.keys()){assert(!key.includes('@'));assert(!key.includes('+1604'));}
 await work.run('booking-notice',{bookingId:'1',status:'confirmed'},'booking-status:1:1');assert.equal(jobs.size,4);
});
test('recipient deliveries are independent so a failed email does not prevent other messages',async()=>{
 const {work,jobs,sent}=fixture();await work.run('booking-notice',{bookingId:'1',status:'confirmed'},'notice:1');
 let failures=0;for(const [key,payload] of jobs){try{await work.run('notification',payload,key);}catch{failures++;}}
 assert.equal(failures,1);assert.equal(sent.length,3);assert(sent.some(message=>message.recipient==='+16045550124'));
});
test('trip reminders include passengers and only mark scheduled notifications once queued',async()=>{
 const {work,jobs,flag}=fixture();
 const reminder={bookingId:'1',tripId:'2',departure:'2030-01-01 12:00:00',minutes:120};
 await work.run('reminder',reminder,'reminder:1:2:120');assert.equal(jobs.size,4);assert.equal(flag(),true);
 assert([...jobs.values()].every(message=>message.template==='reminder'));
 await work.run('reminder',reminder,'reminder:1:2:120');assert.equal(jobs.size,4);
});
test('SMS-only setups notify booker and passengers without queuing unavailable email delivery',async()=>{
 const {work,jobs}=fixture(['sms']);await work.run('booking-notice',{bookingId:'1',status:'confirmed'},'sms-notice:1');
 assert.equal(jobs.size,2);assert([...jobs.values()].every(message=>message.channel==='sms'));
});
