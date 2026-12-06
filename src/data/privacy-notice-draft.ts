// A DRAFT of the federation's privacy policy, for the office to read, complete
// and publish at /admin/governance as document MMAKF-DOC-PRIVACY. Once a
// version is published it is shown at www.mmakf.in/privacy-policy, the address
// given to Meta and Razorpay (/privacy redirects there).
//
// Owner, 15 November 2026: "do what has not [been done], like privacy". Revised
// 24 November 2026 for the Meta app brief, from an audit of what the system
// actually does: the email provider is GoDaddy (not Titan); Vercel Web
// Analytics is switched on (astro.config.mjs), so "no analytics" was untrue;
// fonts, the contact page's map, embedded videos and some images load from
// Google, YouTube and Unsplash; files are kept in Vercel Blob; phones can get
// web-push notifications; and requests to delete or correct data now have a
// form (/data-deletion, src/db/data-requests.ts).
//
// Written with AI help. It is NOT published by anything in the code: the
// governance page offers it to fill its forms, the office reads and corrects
// it, completes every [[blank]] (the decisions docs/PRIVACY.md §6 says only
// MMAKF can make) and publishes it under its own approval. publishVersion()
// refuses a text that still holds a blank. No retention period, certification
// or legal arrangement is stated here that the federation has not decided.

export const PRIVACY_NOTICE_DRAFT = {
  code: 'MMAKF-DOC-PRIVACY',
  title: 'Privacy policy',
  category: 'policy',
  version: '1.0',
  summary: 'How MMAKF collects, uses, shares and protects personal information, the rights you have, and how to reach the federation about it.',
  bodyMarkdown: `# Privacy policy

The Modern Martial Arts Karate-Do Federation of India ("MMAKF", "we") runs www.mmakf.in, the MMAKF app, the online academy, the federation shop and the federation's WhatsApp and email messages. This policy explains what personal information we hold, why, who can see it, how long we keep it and what you can do about it. It is written for members, parents and guardians, coaches, referees and judges, staff, job applicants, and anyone who pays a fee or buys from the shop.

## Who to contact

- The federation office: admin@mmakf.in
- Our grievance officer for personal data: [[name and designation of the grievance officer]], [[their email or phone]]
- To ask us to delete, correct or restrict your data: [Delete or correct your data](https://www.mmakf.in/data-deletion)

## What we hold, and why

**Your account.** What you sign in with (your email, member number or phone; staff, their MMAKF address) and your email address. Your password, and any recovery answers, are stored only in a scrambled (hashed) form that nobody can read back. Staff accounts can add a second sign-in step.

**Members and athletes.** Name, MMAKF ID, date of birth, gender, city, state, club or academy, grade and grading history, membership status and the fees paid. We use them to run your membership, place you in the right age and weight category, and let anyone check that an MMAKF ID or certificate is genuine. Public pages never show a full date of birth.

**Parents and guardians.** For a member under 18: a parent's or guardian's name, relationship and mobile number, and their consent. A parent's account can be linked to their child's record so they can pay and give consent for the child.

**Emergency contact and medical declaration.** An emergency contact, and a medical declaration limited to what we need to know about fitness to train or compete and what to do in an emergency. Medical records are open to very few named people.

**Coaches, referees and judges.** Qualifications, licences, their validity and the events you officiate. The public directory of officials shows your name, your licence, its expiry date and your state.

**Federation and academy affiliation.** For a club, academy, district or state unit: its name, address and the names and contact details of the people who run it, and its affiliation fees.

**Competitions and events.** Entries, category, weight, team, results, medals and rankings. Results of public events are published, with the athlete's name, club and state.

**Documents.** If you apply for a job or an office, or ask for a qualification to be recognised: the CV, certificates, identity proof and clearances you give us. They are used only to decide your application.

**Photographs.** A profile photo appears on the public register only after consent to exactly that: an adult consents for themselves, and a parent or guardian consents for a child. Consent to photography is asked separately at registration and is never ticked in advance. Event photographs may appear in the federation's gallery.

**Payments, invoices and receipts.** What was paid, when, for what and by which method, with the invoice and receipt, kept as the financial record the law requires. Card, UPI and bank details are handled by the payment company, not stored by us.

**Messages.** The WhatsApp messages you exchange with the federation's number, the emails we send you, and the notifications in your account, with whether each was delivered.

**The shop.** Your orders and delivery address. Your basket, saved items, recently viewed products and half-filled orders stay in your own browser until you order. We also count which products are viewed and searched for, and from which country, without your name, account or internet address; these statistics are deleted after 180 days, and you can turn them off in the shop.

**Requests you make to us.** Support requests, complaints, and requests about your data, with what we did about them.

**Records of actions.** Who did what to a record and when, with internet addresses stored only in scrambled form, so misuse can be traced.

## Why we may use it

- **Your consent**, for example for WhatsApp messages, photographs and a child's registration. You can withdraw it at any time; that does not undo what was done before.
- **Information you give us for a purpose**, such as a registration, an entry or a payment, used for that purpose.
- **What the law requires**, such as keeping payment records for tax and accounting.
- **A medical emergency**, to get help for someone.
- **Employment**, for people who work for the federation.

## Children

Many of our members are children. A child's registration needs the consent of a parent or guardian, who gives their own details, and a guardian decides for the child on photographs and messages. We do not track children, monitor their behaviour or show them advertising.

## Who can see it

People who work for the federation see only what their role needs: a club sees its own members, a finance officer sees payments, and medical and safeguarding records are open to very few named people. What anyone can see publicly is limited to what verification needs: name, MMAKF ID, grade, club, state, results and an official's licence. We do not sell personal information and do not use it for advertising. We give information to the police, a court or another authority only when the law requires it.

## Companies that hold it for us

These companies store or carry information on our behalf, only to provide their service to MMAKF:

- **Vercel**: hosts the website and the files uploaded to it, and counts visits to pages (Vercel Web Analytics, which uses no cookies). The website runs on servers in Mumbai, India.
- **Supabase**: our database, in Mumbai, India.
- **Upstash**: a fast store for some site content, lists and limits on repeated requests.
- **Razorpay**: card, UPI, net-banking and wallet payments. If we accept payments from outside India, **PayPal** or **Stripe** handles them.
- **GoDaddy**: our email.
- **Meta (WhatsApp)**: WhatsApp messages, through Meta's official WhatsApp Cloud API, only with members who have agreed to receive them.
- **Your browser's push service** (for example Google, Apple, Mozilla or Microsoft): delivers notifications to your phone if you switch them on.

Some pages also load fonts from **Google**, a map from **Google Maps** (the contact page), videos from **YouTube**, and some images from **Unsplash**. When they load, those companies receive your device's internet address, and YouTube may set its own cookies when you play a video. Some of these companies process information outside India.

## How we contact you

Receipts, certificates, results and confirmations come by email. Routine notices, such as class reminders, timetable changes and fees falling due, come on WhatsApp if you have agreed, and inside your MMAKF account. Account messages, such as a password code, come by email, or by WhatsApp to a number on your own record that has agreed to WhatsApp messages. You can choose in your notification settings to receive routine notices by email as well, and you can stop WhatsApp messages at any time by replying STOP.

## Cookies and your device

We use cookies only to keep you signed in. There are no advertising or tracking cookies. Embedded YouTube videos may set YouTube's own cookies when played.

## Keeping it safe

Information travels over encrypted connections. Passwords and recovery answers are stored only in hashed form, and the keys we use to reach other services are stored encrypted. Access is by role, every change to a record is logged, internet addresses in our records are scrambled, and staff accounts can be protected with a second sign-in step.

## How long we keep it

- Grading records, certificates and competition results are kept permanently, because they are the federation's record of awards that last a lifetime. A mistake is corrected by a new entry, so the history stays honest.
- Payment records are kept for as long as tax and accounting law requires.
- Membership contact details: [[how long after a membership ends they are kept]].
- Applications that do not go ahead: [[how long they are kept]].
- Medical declarations: [[how long they are kept]].
- Shop statistics: 180 days.

## Your rights

Under India's Digital Personal Data Protection Act, 2023, you can:

- **See** what we hold about you: sign in at www.mmakf.in/my, or ask the office.
- **Correct** it, or **ask us to erase** it where the law allows, using [Delete or correct your data](https://www.mmakf.in/data-deletion). Grading records, results and payment records are kept as explained above; when we keep something, we tell you what and why.
- **Withdraw a consent** you gave, such as for WhatsApp messages or photographs.
- **Nominate** someone to act for you if you are unable to.
- **Complain** to our grievance officer (above). If you are not satisfied, you can approach the Data Protection Board of India.

We first check that a request comes from you, or from someone entitled to act for you, such as a child's parent or guardian.

## Changes to this policy

A new version of this policy is published on this page with the date it takes effect. Earlier versions are kept in the federation's document register.

---

Prepared with the help of an AI drafting tool and approved by [[name and office of the person approving it]] on [[date of approval]].
`,
} as const;
