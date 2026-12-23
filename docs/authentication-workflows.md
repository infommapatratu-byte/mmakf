# Authentication workflows

How people sign in to MMAKF (www.mmakf.in, admin.mmakf.in) and Karate India Network (www.karate.net.in), and how they get back in. It describes the code as of 23 December 2026. Brief section 09 and issue 12 are the requirements. Statements name the file that does the work, so each one can be checked.

## Accounts and sign-in names

- **One account per person**, holding any number of roles through role bindings (`src/db/users.ts`, `src/lib/rbac.ts`). A coach can also be an athlete or a parent without a second account. The roles and what each grants are in docs/role-permission-matrix.md.
- **Sign-in name**: the person's own email, member number (`MMAKF-MEM-…`) or phone. Staff, officials, instructors and coaches use `name@department.mmakf.in` (`src/db/sign-in-ids.ts`). That name is not a mailbox: recovery mail goes to the person's own email (`contactEmail`).
- **Create an account**: `/register`, one form. The account and the member record are made together. What the form asks depends on why the person came (`src/lib/registration-intent.ts`, docs/user-journey-matrix.csv). After the account is made, the person is signed in on the next screen and sent on to where they were going.

## Signing in

- `POST /api/auth/login` (`src/pages/api/auth/login.ts`). Every refusal gets the same answer, so it does not reveal which accounts exist. Response timing is equalised too (`equalizeTiming`).
- **Five wrong passwords lock an account for 15 minutes** (`src/db/users.ts`). Each connection is also rate-limited, and failures are recorded at `/admin/security` (`src/db/security-events.ts`).
- **Two-step sign-in**: authenticator app codes (TOTP), plus single-use recovery codes (`src/db/mfa-accounts.ts`, `src/lib/mfa.ts`). Once an account has set it up, a password alone does not sign in. A role that needs two-step sign-in grants nothing until it is set up. A privileged account signing in from a new network alerts the office (`notePrivilegedSignIn`).
- **Sessions**: a signed cookie per domain (`mmakf_user` on mmakf.in). It carries the account's session epoch and a session id. The two domains do not share a cookie. `/my/security` lists the devices signed in, signs one out, or signs out every other device (`src/db/user-sessions.ts`). Changing or resetting a password raises the epoch, which signs out every device.
- **Change password**: `/admin/password` (`POST /api/auth/change-password`). An account given a one-time password must choose its own at the first sign-in.

## Getting back in (issue 12)

The page is `/account/recover` on mmakf.in and `/recover` on karate.net.in. The API is `POST /api/auth/recover`, and the code is `src/db/account-recovery.ts`.

| Way | How it works | Safeguards |
|---|---|---|
| **Email me a link** | A link to the person's own email. It works for 24 hours and once (owner, 23 December 2026). | 32 random bytes, of which only a hash is kept. Opening the link spends nothing, so mail scanners cannot spend it; choosing the password does. Any password change, sign-out-everywhere or two-step change makes earlier links stop working. At most 3 sends an hour per account, plus a limit per connection. The same answer is given whether or not the account exists. |
| **Code on WhatsApp** | Six digits, valid 15 minutes, five tries. Sent to a number on the record that agreed to messages from MMAKF, through the approved `mmakf_login_code` template. | Not for privileged accounts (office, staff, officials), which use the link. The code is stored only as a hash; the delivery log keeps `******`. |
| **The office** | `/admin/accounts` makes a one-time password, shown once to the officer, and the person must change it at first sign-in. A super administrator can reset two-step sign-in. | Only over accounts whose every role the officer could have granted. Audited. |

**After every self-service reset:**

- every session ends;
- the reset is audited (`password_reset`, with how it was done);
- an email to the account's own address says the password was changed ("Your MMAKF password was changed");
- a **privileged account's** reset also raises `password_reset_privileged`, which alerts every super administrator and the office mailbox at once. Its two-step sign-in is still asked for at the next sign-in.

**Return to the task**: `?next=` (a page of this site only, `safeNextPath`) goes from `/my` to the recovery page, into the emailed link and back. After the reset, "Sign in" leads to `/my?next=…`, and signing in lands on the page the person started from. This was checked on the preview: an NKL athlete reset their password and came back to the entry form.

### Withdrawn on 23 December 2026

| Way | Why | What answers now |
|---|---|---|
| A new password emailed in plain text | A password in an email stays readable in the mailbox. The brief: "Never email plaintext passwords." | `send-new-password` answers 410. A temporary password emailed before the change no longer signs in. |
| Date of birth with the sign-in name (`/my`, `/admin`, `/account/recover`) | Others can learn a date of birth. The brief: "Do not allow date of birth alone to reset an account." | `POST /api/auth/reset-password` answers 410. |
| An institution's registration code with an email | The code is printed publicly. | `POST /api/auth/reset-password` answers 410. |
| Two recovery questions (set on `/admin/password`) | The answers can often be found out by others. | `reset-with-answers` and `POST /api/auth/recovery-questions` answer 410. The answers already given stay hashed and unused in `security_answers`. Deleting them needs the owner's decision. |

Each 410 names the way that works ("Email me a link" at /account/recover, or the office), so an old bookmark or page explains itself.

## Not yet provided (brief section 09)

Each item is tracked in docs/remaining-work.md:

- **Email verification**: there is no verify-email step today.
- **Change of email or mobile with verification.**
- **Passkeys.**
- **Customer accounts on karate.net.in** (issue 11). Its sign-in is for Karate India Network staff only.
- **A handoff between the two domains**, so one identity signs in on both without sharing cookies.
- **Required two-step sign-in for every privileged administrator.** Today it is required for the roles `roleNeedsMfa` names; whether every admin role is covered needs checking against docs/role-permission-matrix.md.
