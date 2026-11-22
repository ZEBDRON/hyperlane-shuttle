const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const signal=value=>Object.assign(()=>value,{set:next=>{value=next;}});
const filename=path.join(__dirname,'../src/app/booking-page.ts'),exports_={};
const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021,experimentalDecorators:true}}).outputText;
vm.runInNewContext(code,{exports:exports_,Intl,Date,crypto:require('node:crypto').webcrypto,require:module=>{
 if(module==='@angular/core')return {Component:()=>target=>target,signal};
 if(module==='@angular/forms')return {Validators:new Proxy({}, {get:()=>()=>null})};
 if(module==='libphonenumber-js')return {parsePhoneNumberFromString:()=>({number:'+16045550123'})};
 if(module==='./booking-api')return {bookingError:()=>['Quote unavailable']};
 return {};
}});
const {BookingPage}=exports_;
function fixture(){
 const page=Object.create(BookingPage.prototype);
 Object.assign(page,{errors:signal([]),promoErrors:signal([]),quote:signal(null),busy:signal(false),promo:{value:'',invalid:false,setValue(value){this.value=value;}},appliedPromo:'',
 account:()=>({id:'1'}),options:()=>({bookingEnabled:true,cardEnabled:true}),quoteInput:promoCode=>({passengerCount:2,promoCode}),checkSession(){}});
 return page;
}
test('promo codes are applied explicitly and totals use the authoritative API quote',async()=>{
 const page=fixture();let requested;
 const fare={passengerTotal:2,subtotalCents:10000,customFeeCents:0,discountCents:1000,gstCents:450,totalCents:9450,promoCode:'SAVE10'};
 page.api={quote:async input=>{requested=input;return fare;}};page.promo.value=' save10 ';
 assert.equal(await page.refreshQuote(true),true);assert.equal(requested.promoCode,'SAVE10');assert.equal(page.quote(),fare);assert.equal(page.promoNeedsApply,false);
 page.promo.value='OTHER';assert.equal(page.promoNeedsApply,true);
 page.promo.value='';await page.refreshQuote(true);assert.equal(requested.promoCode,'');assert.equal(page.appliedPromo,'');assert.equal(page.busy(),false);
});
test('a failed fare refresh clears the old quote and prevents payment with stale pricing',async()=>{
 const page=fixture();page.quote.set({totalCents:10500});page.api={quote:async()=>{throw new Error('Unavailable');}};
 assert.equal(await page.refreshQuote(),false);assert.equal(page.quote(),null);assert.equal(page.busy(),false);assert.equal(page.errors().length,1);
});
test('payment options respect deployment settings and zero-value bookings require no card method',()=>{
 const page=fixture();page.quote.set({totalCents:10500});assert.equal(page.paymentAvailable,true);
 page.options=()=>({bookingEnabled:true,cardEnabled:false});assert.equal(page.paymentAvailable,false);
 page.quote.set({totalCents:0});assert.equal(page.paymentAvailable,true);
 page.options=()=>({bookingEnabled:false,cardEnabled:true});assert.equal(page.paymentAvailable,false);
});
test('payment submission stops for missing quotes, unapplied promos and repeat clicks',async()=>{
 for(const override of [page=>page.quote.set(null),page=>{page.promo.value='NEW';},page=>page.busy.set(true)]){
  const page=fixture();page.quote.set({totalCents:10500});override(page);
  page.pending={set(){assert.fail('An ineligible checkout must not create a payment request');}};
  await page.submit();
 }
});

test('guests can submit a valid quote using the guest booking flow',async()=>{
 const page=fixture();page.account=()=>null;page.quote.set({totalCents:10500});
 page.safety={setValidators(){},updateValueAndValidity(){},markAsTouched(){},invalid:false,value:false};
 page.travellers={controls:[{controls:{age:{value:null}}}],getRawValue:()=>[{fullName:'Guest Passenger',age:null}]};
 page.booker={getRawValue:()=>({name:'Guest Passenger',email:'guest@example.invalid',phone:'+16045550123',notes:''})};
 page.quoteInput=()=>({serviceMode:'shuttle',passengerCount:1});page.pending=signal(null);let created=false;page.create=async()=>{created=true;};
 await page.submit();assert.equal(created,true);assert.equal(page.pending().accountId,null);assert.equal(page.pending().input.paymentMethod,'card');assert.equal(page.pending().input.travellers[0].fullName,'Guest Passenger');
});
