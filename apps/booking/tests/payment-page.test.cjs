const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const signal=value=>Object.assign(()=>value,{set:next=>{value=next;}});
const filename=path.join(__dirname,'../src/app/booking-page.ts'),exports_={};
const redirects=[];
const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021,experimentalDecorators:true}}).outputText;
vm.runInNewContext(code,{exports:exports_,Intl,Date,window:{location:{assign:url=>redirects.push(url)}},crypto:require('node:crypto').webcrypto,require:module=>{
 if(module==='@angular/core')return {Component:()=>target=>target,signal};
 if(module==='@angular/forms')return {Validators:new Proxy({}, {get:()=>()=>null})};
 if(module==='libphonenumber-js')return {parsePhoneNumberFromString:()=>({number:'+16045550123'})};
 if(module==='./booking-api')return {bookingError:()=>['Quote unavailable']};
 return {};
}});
const {BookingPage}=exports_;
const signedInProfile={id:'1',role:'customer',fullName:'Alex Morgan',email:'alex@example.invalid',phone:'+16045550123',altPhone:null};
function accountFixture(){
 const page=fixture();
 const control=value=>({value,dirty:false,setValue(next){this.value=next;}});
 const firstPassenger={fullName:'',phone:''};
 Object.assign(page,{account:signal(null),booker:{controls:{name:control(''),email:control(''),phone:control(''),notes:control('Please call on arrival')}},
  useBooker:{value:true},travellers:{at:()=>({patchValue:values=>Object.assign(firstPassenger,values)})},
  returnId:signal(''),returned:signal(''),pending:signal(null),loading:signal(true),
  route:{snapshot:{queryParamMap:{get:()=>null}}},sides:[],loadCatalog:async()=>{},
  auth:{me:async()=>signedInProfile},refreshQuote:async()=>true});
 return {page,firstPassenger};
}
test('restoring a signed-in session prefills user details and the first passenger',async()=>{
 const {page,firstPassenger}=accountFixture();await page.ngOnInit();
 assert.equal(page.account(),signedInProfile);assert.equal(page.booker.controls.name.value,'Alex Morgan');
 assert.equal(page.booker.controls.email.value,'alex@example.invalid');assert.equal(page.booker.controls.phone.value,'+16045550123');
 assert.deepEqual(firstPassenger,{fullName:'Alex Morgan',phone:'+16045550123',email:'alex@example.invalid'});
 assert.equal(page.booker.controls.notes.value,'Please call on arrival');
});
test('signing in during booking fills untouched fields while keeping typed details and independent passengers',async()=>{
 const {page,firstPassenger}=accountFixture();
 page.booker.controls.name.value='Someone Else';page.booker.controls.name.dirty=true;page.useBooker.value=false;
 firstPassenger.fullName='Separate passenger';
 await page.signedIn({...signedInProfile,phone:null,altPhone:'+16045550124'});
 assert.equal(page.booker.controls.name.value,'Someone Else');assert.equal(page.booker.controls.email.value,'alex@example.invalid');
 assert.equal(page.booker.controls.phone.value,'+16045550124');assert.equal(firstPassenger.fullName,'Separate passenger');
});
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

function checkoutFixture(){
 const page=fixture();
 Object.assign(page,{returnId:signal('42'),returned:signal('success'),paymentVerified:signal(false),result:signal(null),focusPanel(){}});
 return page;
}
test('payment success requires a Stripe success return and a server-verified paid card result',async()=>{
 for(const [returned,status,method,start,expected] of [
  ['success','paid','card',false,true],['success','pending','card',false,false],
  ['success','unpaid','card',false,false],['cancel','paid','card',false,false],
  ['','paid','card',false,false],['success','paid','free',false,false],['success','paid','card',true,false],
 ]){
  const page=checkoutFixture();page.returned.set(returned);
  page.api={checkout:async(id,requestedStart,guest)=>{
   assert.equal(id,'42');assert.equal(requestedStart,start);assert.equal(guest,false);
   assert.equal(page.paymentVerified(),false);
   return {id,status:status==='paid'?'pending_confirmation':'pending_payment',paymentStatus:status,paymentMethod:method};
  }};
  await page.checkout(start);assert.equal(page.paymentVerified(),expected,JSON.stringify({returned,status,method,start}));
  assert.equal(page.busy(),false);
 }
});
test('failed return verification clears prior success and a later verified retry can succeed',async()=>{
 const page=checkoutFixture();page.paymentVerified.set(true);
 page.api={checkout:async()=>{throw new Error('Provider unavailable');}};
 await page.checkout(false);assert.equal(page.paymentVerified(),false);assert.equal(page.errors().length,1);
 page.api.checkout=async()=>({paymentStatus:'paid',paymentMethod:'card',status:'pending_confirmation'});
 await page.checkout(false);assert.equal(page.paymentVerified(),true);assert.equal(page.errors().length,0);
});
test('guest checkout redirects to Stripe without displaying payment success',async()=>{
 const page=checkoutFixture();page.account=()=>null;page.returned.set('');redirects.length=0;
 page.api={checkout:async(id,start,guest)=>{
  assert.equal(guest,true);assert.equal(start,true);
  return {id,paymentMethod:'card',paymentStatus:'pending',status:'pending_payment',checkoutUrl:'https://checkout.stripe.com/test'};
 }};
 await page.checkout(true);assert.deepEqual(redirects,['https://checkout.stripe.com/test']);assert.equal(page.paymentVerified(),false);
});
test('saving a card booking never emits a success toast before Stripe checkout',async()=>{
 const page=checkoutFixture();page.returned.set('success');page.paymentVerified.set(true);
 page.pending=signal({accountId:'1',input:{paymentMethod:'card'},key:'same-key'});
 page.api={create:async()=>({id:'42',bookingNumber:'SH42',paymentMethod:'card',paymentStatus:'unpaid',status:'pending_payment'})};
 page.toast={success(){assert.fail('Saving an unpaid booking must not show success');}};
 page.router={navigate:async()=>true};page.route={};let started=false;
 page.checkout=async start=>{started=start;assert.equal(page.paymentVerified(),false);assert.equal(page.returned(),'');};
 await page.create();assert.equal(started,true);assert.equal(page.pending(),null);assert.equal(page.returnId(),'42');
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
 page.childrenTravelling={value:false};page.travellers={getRawValue:()=>[{fullName:'Guest Passenger',phone:'+16045550123',email:''}]};
 page.booker={getRawValue:()=>({name:'Guest Passenger',email:'guest@example.invalid',phone:'+16045550123',notes:''})};
 page.quoteInput=()=>({serviceMode:'shuttle',passengerCount:1});page.pending=signal(null);let created=false;page.create=async()=>{created=true;};
 await page.submit();assert.equal(created,true);assert.equal(page.pending().accountId,null);assert.equal(page.pending().input.paymentMethod,'card');assert.equal(page.pending().input.travellers[0].fullName,'Guest Passenger');assert.equal(page.pending().input.travellers[0].phone,'+16045550123');
});
