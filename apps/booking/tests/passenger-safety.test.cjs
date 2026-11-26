const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const signal=value=>Object.assign(()=>value,{set:next=>{value=next;}});
const validators=new Proxy({}, {get:()=>()=>null});
function load(name){
 const filename=path.join(__dirname,'../src/app',name+'.ts'),exports={};
 const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021,experimentalDecorators:true}}).outputText;
 vm.runInNewContext(code,{exports,Intl,Date,require:module=>{
  if(module==='@angular/core')return {Component:()=>target=>target,ViewChild:()=>()=>{},signal};
  if(module==='@angular/forms')return {Validators:validators};
  if(module==='libphonenumber-js')return {};
  return {};
 }});return exports;
}
const {BookingPage}=load('booking-page');
function fixture(childrenTravelling,invalid=false){
 const page=Object.create(BookingPage.prototype);let agreed=false;
 Object.assign(page,{step:signal(1),errors:signal([]),safetyNotice:signal(false),safety:{setValue:value=>{agreed=value;}},
 booker:{invalid,markAllAsTouched(){}},travellers:{invalid:false,markAllAsTouched(){},controls:[{controls:{fullName:{value:"Passenger"}}}]},
 childrenTravelling:{value:childrenTravelling},syncTraveller(){},focusInvalid(){this.focused=true;},go(step){this.step.set(step);},account:()=>null,quote:()=>({totalCents:1000})});
 return {page,agreed:()=>agreed};
}
test('child and infant declaration requires acknowledgement before checkout',async()=>{
 const {page,agreed}=fixture(true);await page.next();assert.equal(page.step(),1);assert.equal(page.safetyNotice(),true);assert.equal(agreed(),false);
 await page.confirmPassengerSafety();assert.equal(page.safetyNotice(),false);assert.equal(page.step(),2);assert.equal(agreed(),true);
});
test('bookings without children skip the modal and invalid passenger details cannot advance',async()=>{
 const adult=fixture(false);await adult.page.next();assert.equal(adult.page.safetyNotice(),false);assert.equal(adult.page.step(),2);
 const invalid=fixture(true,true);await invalid.page.next();assert.equal(invalid.page.step(),1);assert.equal(invalid.page.safetyNotice(),false);assert.equal(invalid.page.focused,true);
});
test('returning to passenger details requires fresh acknowledgement when children are travelling',async()=>{
 const {page,agreed}=fixture(true);await page.next();await page.confirmPassengerSafety();
 page.step.set(1);await page.next();assert.equal(page.step(),1);assert.equal(page.safetyNotice(),true);assert.equal(agreed(),false);
 page.childrenTravelling.value=false;page.safetyNotice.set(false);await page.next();assert.equal(page.step(),2);assert.equal(agreed(),false);
});
