// A DRAFT of how to ask MMAKF to delete, correct or restrict personal data,
// for the office to read, complete and publish at /admin/governance as
// document MMAKF-DOC-DATA-RIGHTS. Once published it is shown at
// www.mmakf.in/data-deletion above the request form, the address given to Meta
// as the data deletion instructions URL.
//
// Written with AI help for the owner's Meta app brief (24 November 2026) from
// what the request system actually does (src/db/data-requests.ts): an emailed
// private link that confirms the address, the office's identity check, a
// decision, an email at each step, records kept back with a reason for each,
// and nothing deleted automatically. The steps it describes are the ones the
// office has tools for: disabling a sign-in, removing contact details,
// corrections (a second officer for name and date of birth), WhatsApp opt-out.
//
// NOT published by anything in the code; the office approves it by name.

export const DATA_RIGHTS_DRAFT = {
  code: 'MMAKF-DOC-DATA-RIGHTS',
  title: 'Deleting or correcting your data',
  category: 'policy',
  version: '1.0',
  summary: 'How to ask MMAKF to delete an account or personal data, to correct it or to restrict its use, how we check it is you, and what we may have to keep.',
  bodyMarkdown: `# Deleting or correcting your data

You can ask the Modern Martial Arts Karate-Do Federation of India ("MMAKF") to:

- delete your MMAKF account;
- delete personal information we hold about you;
- correct information that is wrong or incomplete;
- restrict how your information is used, or withdraw a consent you gave.

## How to ask

- Use the form on this page, or write to admin@mmakf.in from the email address on your record.
- A parent or guardian asks on behalf of a child under 18. Someone acting for another adult must show they are authorised to.
- Give your MMAKF ID if you have one: it helps us find your record.

## How we check it is you

- We email a private link to the address on the request. Opening it confirms the address is yours, and shows the progress of your request at any time.
- The federation office then checks the request against our records: for example, that it was made while signed in to your own account, by a call to the mobile number on your record, or with proof of identity shown in person. For a child, we check that the person asking is the child's parent or guardian on our record.
- We do not act on a request we cannot confirm, and we tell you if that happens.

## What happens next

We record each step, and email you when your identity is confirmed, when we decide, and when the request is complete. While it is open you can withdraw it from the link in our first email.

- **Deleting your account**: we disable your sign-in so it can no longer be used, remove the personal details we no longer need, and tell you what is kept and why.
- **Deleting personal information**: we remove what we no longer need, and tell you what is kept and why.
- **Correcting information**: we correct it. A change to your name or date of birth is checked by a second officer, because those decide competition categories and what certificates say.
- **Restricting a use, or withdrawing consent**: we stop or limit that use. WhatsApp messages also stop at once if you reply STOP.

If we cannot do all that you ask, we tell you which part and why.

## What we may have to keep

Even after a deletion some records are kept, because the law or the federation's duties require them:

- payment records, invoices and receipts, for tax and accounting law;
- grading records and certificates, which are lifelong credentials that others may need to verify;
- competition entries and results, the federation's record of public events;
- safeguarding records, which protect children;
- disciplinary records;
- records needed for an open complaint, dispute or legal claim;
- anything else a law requires us to keep.

When we keep something, we tell you what and why, and it is used only for that reason.

## If you are not satisfied

Write to our grievance officer, named in the [Privacy policy](https://www.mmakf.in/privacy-policy). If you are still not satisfied, you can approach the Data Protection Board of India.

---

Prepared with the help of an AI drafting tool and approved by [[name and office of the person approving it]] on [[date of approval]].
`,
} as const;
