// Transactional email from the Worker through the Resend HTTP API.
// Plain text only and no links, so a sign-in email can't be mistaken for (or used as) a phishing lure.
export type MailEnv={RESEND_API_KEY?:string;EMAIL_FROM?:string}
export class MailUnavailable extends Error {}

export async function sendMail(env:MailEnv,to:string,subject:string,text:string){
 if(!env.RESEND_API_KEY||!env.EMAIL_FROM)throw new MailUnavailable('Email is not configured')
 const res=await fetch('https://api.resend.com/emails',{
  method:'POST',
  headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},
  body:JSON.stringify({from:env.EMAIL_FROM,to:[to],subject,text}),
 })
 if(!res.ok)throw new MailUnavailable('Email provider refused the message ('+res.status+')')
}

export const signInCodeEmail=(code:string)=>({
 subject:'Your Guardium Inventory sign-in code',
 text:`Your Guardium Inventory sign-in code is ${code}

It expires in 10 minutes and works only in the browser where you signed in.

If you didn't just try to sign in, someone may know your password. Reset it from the sign-in page and tell your administrator.

Guardium Security Services`,
})

export const passwordChangedEmail=(when:Date)=>({
 subject:'Your Guardium Inventory password was changed',
 text:`The password for your Guardium Inventory staff account was changed on ${when.toLocaleString('en-CA',{timeZone:'America/Edmonton',dateStyle:'long',timeStyle:'short'})} (Alberta time).

If you made this change, you don't need to do anything.

If you didn't, contact your administrator right away so they can sign the account out everywhere.

Guardium Security Services`,
})
