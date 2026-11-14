// A DRAFT of the federation's privacy notice, for the office to read, complete
// and publish at /admin/governance as document MMAKF-DOC-PRIVACY (owner, 15
// November 2026: "do what has not [been done], like privacy").
//
// Written with AI help from docs/PRIVACY.md and from what the system actually
// does with personal data. It is NOT published by anything in the code: the
// governance page offers it to fill its forms, the office reads and corrects
// it, completes every [[blank]] — the decisions docs/PRIVACY.md §6 says only
// MMAKF can make — and publishes it under its own approval. publishVersion()
// refuses a text that still holds a blank.

export const PRIVACY_NOTICE_DRAFT = {
  code: 'MMAKF-DOC-PRIVACY',
  title: 'Privacy notice',
  category: 'policy',
  version: '1.0',
  summary: 'How MMAKF collects, uses, shares and protects personal information, and how to reach the federation about it.',
  bodyMarkdown: `# Privacy notice

The Modern Martial Arts Karate-Do Federation of India ("MMAKF", "we") runs www.mmakf.in, the MMAKF app, the online academy, the federation shop and the federation's WhatsApp messages. This notice explains what personal information we hold, why, who can see it, and what you can do about it. It is written for members, parents and guardians, coaches, staff and anyone who pays a fee or buys from the shop.

## Who to contact

- The federation office: admin@mmakf.in
- Our grievance officer for personal data: [[name and designation of the grievance officer]], [[their email or phone]]

## What we hold, and why

- **Name, MMAKF ID, city, state and club**: to run your membership, and so anyone can check that a member ID or certificate is genuine.
- **Grades, grading history, competition results and rankings**: the federation's record of your karate. Results of public events are public.
- **Date of birth**: to place you in the right age category and to know when a member is a child. Public pages never show your full date of birth.
- **Email, mobile number and address**: to send you receipts, certificates, confirmations and notices, and to deliver shop orders.
- **A parent's or guardian's name, relationship and mobile number** (members under 18): for their consent and for emergencies.
- **An emergency contact**: karate is a contact sport.
- **A medical declaration**: only what is needed to know you are fit to train or compete and what to do in an emergency.
- **Payments and orders**: what was paid, when and for what, kept as the financial record the law requires. Card and bank details are handled by the payment company, not stored by us.
- **Your account**: your sign-in ID, and your password and recovery answers stored only in scrambled (hashed) form that nobody can read back.
- **Records of actions**: who did what to a record, with internet addresses stored only in scrambled form, so misuse can be traced.
- **Anonymous shop statistics**: which products are viewed and searched for, and from which country, without your name, account or internet address. They are deleted after 180 days, and you can turn them off in the shop.

## Children

Many of our members are children. A child's registration needs the consent of a parent or guardian, who is asked for their details. We do not track children, monitor their behaviour or show them advertising. Consent to photography is asked separately, and is never ticked in advance.

## Who can see it

People who work for the federation see only what their role needs: a club sees its own members, a finance officer sees payments, and medical and safeguarding records are open to very few named people. What anyone can see publicly is limited to what verification needs: name, MMAKF ID, grade, club and results. We do not sell personal information, and we do not use it for advertising.

## Companies that hold it for us

These companies store or carry information on our behalf, only to provide their service to MMAKF:

- **Vercel**: hosts the website and the files on it; the website runs on servers in Mumbai, India.
- **Supabase**: our database, in Mumbai, India.
- **Upstash**: a fast store for some site content and lists.
- **Razorpay**: card, UPI and bank payments in India. **Stripe** or **PayPal**: payments from outside India, only if you choose them.
- **Titan**: our email.
- **Meta (WhatsApp)**: WhatsApp messages, only to members who have agreed to receive them.
- **YouTube**: shows our live classes. No member information is passed to it.

## How we contact you

Routine notices, such as class reminders, timetable changes and fees falling due, come on WhatsApp (if you have agreed) and inside your MMAKF account. Receipts, certificates, results and confirmations also come by email. Account messages, such as a password code, come by email. You can choose to receive routine notices by email as well in your notification settings, and you can stop WhatsApp messages at any time by replying STOP.

## Cookies and your device

We use cookies only to keep you signed in. Your shop basket, saved items, recently viewed products and half-filled orders are kept in your own browser, and are not sent to us until you order. There are no advertising or tracking cookies, and no third-party analytics.

## How long we keep it

- Grading records, certificates and competition results are kept permanently, because they are the federation's record of awards that last a lifetime.
- Payment records are kept for as long as tax and accounting law requires.
- Membership contact details: [[how long after a membership ends they are kept]].
- Applications that do not go ahead: [[how long they are kept]].
- Medical declarations: [[how long they are kept]].

## Your rights

Under India's Digital Personal Data Protection Act, 2023, you can:

- **See** what we hold about you: sign in at www.mmakf.in/my.
- **Correct** it: ask the office. A grade or result is corrected by a new entry, so the history stays honest.
- **Ask us to erase** it, where the law allows. Grading records and results are kept as the federation's record.
- **Withdraw a consent** you gave, such as for WhatsApp messages or photography.
- **Nominate** someone to act for you if you are unable to.
- **Complain** to our grievance officer (above). If you are not satisfied, you can approach the Data Protection Board of India.

## Keeping it safe

Information travels over encrypted connections. Passwords and recovery answers are stored only in hashed form. Access is by role, every change to a record is logged, and staff accounts can be protected with a second sign-in step.

## Changes to this notice

A new version of this notice is published on this page with the date it takes effect. Earlier versions are kept in the federation's document register.

---

Prepared with the help of an AI drafting tool and approved by [[name and office of the person approving it]] on [[date of approval]].
`,
} as const;
