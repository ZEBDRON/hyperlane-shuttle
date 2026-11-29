const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),ts=require('typescript');
const filename=path.join(__dirname,'../src/app/shared/configuration/configuration.ts');
const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021}}).outputText;
function configureFromProcess(env) {
 const exports={};
 vm.runInNewContext(code,{exports,require,URL,process:{env}});
 return exports.configuration();
}

function configure(values={},overrides={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hyperlane-runtime-'));
 try{
  const base={DB_HOST:'127.0.0.1',DB_NAME:'test_config',DB_USER:'test',DB_PASSWORD:'test',SESSION_SECRET:'x'.repeat(40),CORS_ORIGINS:'http://localhost:4200,http://localhost:4201',PUBLIC_API_URL:'http://localhost:3000',BOOKING_APP_URL:'http://localhost:4200',ADMIN_APP_URL:'http://localhost:4201',GOOGLE_CLIENT_ID:'123.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'test-oauth-secret',...values};
  fs.writeFileSync(path.join(dir,`.env.${overrides.APP_ENV ?? 'development'}`),Object.entries(base).map(([k,v])=>`${k}=${v}`).join('\n'));
  return configureFromProcess({APP_ENV:'development',NODE_ENV:'development',HYPER_CORE_APP_ROOT:dir,...overrides});
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test('normal runtime needs no migration switches and detects configured providers',()=>{
 const bare=configure();assert.equal(bare.stripe.enabled,false);assert.equal(bare.notifications.enabled,false);assert.equal(bare.reminders.enabled,false);
 assert.equal('bookingWritesEnabled' in bare,false);assert.equal('enabled' in bare.worker,false);assert.equal('paymentReconciliationEnabled' in bare,false);
 const configured=configure({STRIPE_SECRET_KEY:'sk_test_example',SMTP_HOST:'smtp.example.invalid',MAIL_FROM_EMAIL:'dispatch@example.invalid'});
 assert.equal(configured.stripe.enabled,true);assert.equal(configured.notifications.enabled,true);assert.equal(configured.reminders.enabled,true);
 assert.equal(configured.stripe.returnUrl,'http://localhost:4200');assert.equal(configured.stripe.webhook,undefined);
});
test('provider validation and process overrides remain enforced',()=>{
 assert.equal(configure({PORT:'3000'},{PORT:'3100'}).port,3100);
 assert.throws(()=>configure({STRIPE_SECRET_KEY:'sk_live_example'}),/Live Stripe credentials/);
 assert.throws(()=>configure({STRIPE_SECRET_KEY:'invalid'}),/Stripe Checkout configuration/);
 assert.throws(()=>configure({STRIPE_SECRET_KEY:'sk_test_example',STRIPE_WEBHOOK_SECRET:'invalid'}),/Stripe Checkout configuration/);
 assert.throws(()=>configure({SESSION_SECRET:'short'}),/SESSION_SECRET/);
 assert.throws(()=>configure({CORS_ORIGINS:'*'}));
});

test('configured SMS enables booking notifications and reminders independently of SMTP',()=>{
 const config=configure({TWILIO_ACCOUNT_SID:'AC'+'a'.repeat(32),TWILIO_AUTH_TOKEN:'test-token',TWILIO_FROM_NUMBER:'+16045550123'});
 assert.equal(config.notifications.enabled,true);assert.equal(config.notifications.smsEnabled,true);
 assert.equal(config.notifications.emailEnabled,false);assert.equal(config.reminders.enabled,true);
});

test('staging template supports admin OAuth and secure sessions behind the HTTPS proxy',()=>{
 const template=require('dotenv').parse(fs.readFileSync(path.join(__dirname,'../.env.staging.example')));
 const values={...template,DB_HOST:'127.0.0.1',DB_NAME:'test_config',DB_USER:'test',DB_PASSWORD:'test',SESSION_SECRET:'x'.repeat(40),GOOGLE_CLIENT_ID:'123.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'test-oauth-secret'};
 const runtime={APP_ENV:'staging',NODE_ENV:'production'};
 const config=configure(values,runtime);
 assert.equal(config.adminGoogle.redirectUri,'https://admin-staging.hyperlane.ca/auth/callback');
 assert.ok(config.origins.includes('https://admin-staging.hyperlane.ca'));
 assert.ok(config.origins.includes('https://staging.hyperlane.ca'));
 assert.ok(config.origins.includes('https://driver.staging.hyperlane.ca'));
 assert.equal(config.trustProxyHops,1);
 assert.equal(config.session.secure,true);
 assert.equal(config.session.sameSite,'lax');
 assert.throws(()=>configure({...values,CORS_ORIGINS:'https://staging.hyperlane.ca'},runtime),/ADMIN_APP_URL must be an allowed CORS origin/);
 assert.throws(()=>configure({...values,SESSION_COOKIE_SECURE:'false'},runtime),/Hosted cookies require HTTPS/);
 assert.throws(()=>configure({...values,GOOGLE_CLIENT_SECRET:''},runtime),/Missing configuration: GOOGLE_CLIENT_SECRET/);
});

test('managed hosting can start with injected settings and an assigned port', () => {
 const template = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '../.env.staging.example')));
 const env = {
  ...template,
  APP_ENV: 'staging',
  NODE_ENV: 'production',
  PORT: '3107',
  DB_HOST: '127.0.0.1',
  DB_NAME: 'test_config',
  DB_USER: 'test',
  DB_PASSWORD: 'test',
  SESSION_SECRET: 'x'.repeat(40),
  GOOGLE_CLIENT_ID: '123.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'test-oauth-secret',
 };
 assert.equal(configureFromProcess(env).port, 3107);
 assert.equal(configureFromProcess(env).outboxCronToken, undefined);
 assert.equal(configureFromProcess({ ...env, OUTBOX_CRON_TOKEN: 'a'.repeat(64) }).outboxCronToken, 'a'.repeat(64));
 assert.throws(() => configureFromProcess({ ...env, OUTBOX_CRON_TOKEN: 'short' }), /OUTBOX_CRON_TOKEN/);
 assert.throws(() => configureFromProcess({ ...env, DB_PASSWORD: '' }), /Missing configuration: DB_PASSWORD/);
 assert.throws(() => configureFromProcess({ ...env, APP_ENV: 'development' }), /HYPER_CORE_APP_ROOT must be absolute/);
 const emptyDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'hyperlane-runtime-empty-'));
 try {
  assert.throws(() => configureFromProcess({ ...env, HYPER_CORE_APP_ROOT: emptyDirectory }), /Selected environment file cannot be loaded/);
 } finally {
  fs.rmdirSync(emptyDirectory);
 }
});
