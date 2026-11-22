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
const {passengerAgeGroups}=load('passenger-safety-dialog');
const {BookingPage}=load('booking-page');
function fixture(ages,invalid=false){
 const page=Object.create(BookingPage.prototype);let agreed=false;
 Object.assign(page,{step:signal(1),errors:signal([]),safetyNotice:signal(false),safety:{setValue:value=>{agreed=value;}},
 booker:{invalid,markAllAsTouched(){}},travellers:{invalid:false,markAllAsTouched(){},controls:ages.map(age=>({controls:{age:{value:age}}}))},
 syncTraveller(){},focusInvalid(){this.focused=true;},go(step){this.step.set(step);},account:()=>null,quote:()=>({totalCents:1000})});
 return {page,agreed:()=>agreed};
}
test('age notices distinguish infants, children and adults at every boundary',()=>{
 for(const [age,infants,children] of [[null,0,0],[0,1,0],[1,1,0],[2,0,1],[11,0,1],[12,0,0],[40,0,0]]){
  const result=passengerAgeGroups([age]);assert.equal(result.infants,infants);assert.equal(result.children,children);
 }
 const mixed=passengerAgeGroups([null,0,1,2,11,12]);assert.equal(mixed.infants,2);assert.equal(mixed.children,2);
});
test('child and infant passengers must acknowledge the modal before checkout',async()=>{
 for(const ages of [[null,0],[null,1],[null,2],[null,11],[null,0,7]]){
  const {page,agreed}=fixture(ages);await page.next();assert.equal(page.step(),1);assert.equal(page.safetyNotice(),true);assert.equal(agreed(),false);
  await page.confirmPassengerSafety();assert.equal(page.safetyNotice(),false);assert.equal(page.step(),2);assert.equal(agreed(),true);
 }
});
test('adults skip the modal and invalid passenger details cannot advance',async()=>{
 const adult=fixture([null,12,40]);await adult.page.next();assert.equal(adult.page.safetyNotice(),false);assert.equal(adult.page.step(),2);
 const invalid=fixture([null,1],true);await invalid.page.next();assert.equal(invalid.page.step(),1);assert.equal(invalid.page.safetyNotice(),false);assert.equal(invalid.page.focused,true);
});
test('returning to passenger details requires a fresh acknowledgement of the current ages',async()=>{
 const {page,agreed}=fixture([null,2]);await page.next();await page.confirmPassengerSafety();
 page.step.set(1);page.travellers.controls[1].controls.age.value=1;await page.next();assert.equal(page.step(),1);assert.equal(page.safetyNotice(),true);assert.equal(agreed(),false);
});
