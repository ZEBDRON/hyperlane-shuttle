const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const {createRequire}=require('node:module');
const filename=path.join(__dirname,'../src/app/shared/email/customer-email-policy.ts'),exports_={};
const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021}}).outputText;
vm.runInNewContext(code,{exports:exports_,require:createRequire(filename),setTimeout,clearTimeout,Date});
const {CustomerEmailPolicy}=exports_,mx=[{exchange:'mx.mail-provider.ca',priority:10}];
const rejects=async(policy,email,code,status=400)=>assert.rejects(policy.validate(email),error=>error.getStatus()===status&&error.getResponse().code===code);

test('hosted environments block reserved, placeholder and disposable addresses before DNS',async()=>{
 for(const environment of ['staging','production']){
  let calls=0;const policy=new CustomerEmailPolicy(environment,async()=>{calls++;return mx;});
  for(const email of ['alice@example.com','alice@sub.example.org','alice@company.invalid','alice@localhost.test']) await rejects(policy,email,'EMAIL_PLACEHOLDER_NOT_ALLOWED');
  for(const email of ['test@gmail.com','test123+trips@gmail.com','dummy@outlook.com','noreply@company.ca']) await rejects(policy,email,'EMAIL_PLACEHOLDER_NOT_ALLOWED');
  for(const email of ['alice@mailinator.com','alice@sub.mailinator.com','alice@guerrillamail.com','alice@yopmail.com']) await rejects(policy,email,'EMAIL_DISPOSABLE_NOT_ALLOWED');
  for(const email of ['not-an-email','alice@[127.0.0.1]','alice@localhost','alice@@gmail.com']) await rejects(policy,email,'EMAIL_INVALID');
  assert.equal(calls,0);
 }
});
test('normal providers, business domains and plus aliases remain valid and normalize safely',async()=>{
 const domains=[];const policy=new CustomerEmailPolicy('production',async domain=>{domains.push(domain);return mx;});
 assert.equal(await policy.validate(' Alice+Trip@GMAIL.COM '),'alice+trip@gmail.com');
 assert.equal(await policy.validate('reservations@shuttle-company.ca'),'reservations@shuttle-company.ca');
 assert.equal(await policy.validate('bob@outlook.com'),'bob@outlook.com');
 assert.equal(await policy.validate('alice@bücher.de'),'alice@xn--bcher-kva.de');
 assert.deepEqual(domains,['gmail.com','shuttle-company.ca','outlook.com','xn--bcher-kva.de']);
});
test('development permits test email domains without performing DNS lookups',async()=>{
 const policy=new CustomerEmailPolicy('development',async()=>assert.fail('Development must not require DNS'));
 assert.equal(await policy.validate(' TEST@EXAMPLE.INVALID '),'test@example.invalid');
 assert.equal(await policy.validate('alice@mailinator.com'),'alice@mailinator.com');
});
test('nonexistent domains, empty MX and null MX cannot receive bookings',async()=>{
 for(const result of [[],[{exchange:'.',priority:0}],[{exchange:'',priority:0}],'ENOTFOUND','ENODATA']){
  let calls=0;const policy=new CustomerEmailPolicy('staging',async()=>{calls++;if(typeof result==='string')throw Object.assign(new Error(),{code:result});return result;});
  await rejects(policy,'alice@invalid-provider.ca','EMAIL_DOMAIN_UNDELIVERABLE');
  await rejects(policy,'bob@invalid-provider.ca','EMAIL_DOMAIN_UNDELIVERABLE');assert.equal(calls,1);
 }
});
test('transient DNS failures fail closed with retryable errors rather than accepting junk or caching outages',async()=>{
 let calls=0;const policy=new CustomerEmailPolicy('production',async()=>{if(++calls===1)throw Object.assign(new Error(),{code:'ETIMEOUT'});return mx;});
 await rejects(policy,'alice@company.ca','EMAIL_VALIDATION_UNAVAILABLE',503);
 assert.equal(await policy.validate('alice@company.ca'),'alice@company.ca');assert.equal(calls,2);
});
test('concurrent requests share one lookup and successful checks are cached',async()=>{
 let calls=0,finish;const lookup=new Promise(resolve=>finish=resolve);
 const policy=new CustomerEmailPolicy('production',async()=>{calls++;return lookup;});
 const first=policy.validate('alice@company.ca'),second=policy.validate('bob@company.ca');finish(mx);
 assert.deepEqual(await Promise.all([first,second]),['alice@company.ca','bob@company.ca']);
 await policy.validate('charlie@company.ca');assert.equal(calls,1);
});
test('distinct in-flight lookups are bounded and recover when DNS completes',async()=>{
 const finish=[];const policy=new CustomerEmailPolicy('production',()=>new Promise(resolve=>finish.push(resolve)));
 const checks=Array.from({length:32},(_,i)=>policy.validate(`alice@business-${i}.ca`));
 await rejects(policy,'alice@overflow-business.ca','EMAIL_VALIDATION_UNAVAILABLE',503);
 finish.forEach(resolve=>resolve(mx));await Promise.all(checks);
 const recovery=policy.validate('alice@overflow-business.ca');finish.at(-1)(mx);await recovery;
});
