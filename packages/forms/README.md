# @openprim/forms

Form definitions, validation, spam checks and stored submissions.

```sh
npm install @openprim/forms @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { defineForm } from '@openprim/forms'
import { issueRenderToken } from '@openprim/forms/antispam'
import { createDbSubmissionStore, formsSchema, recordSubmission } from '@openprim/forms/store'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: formsSchema })
const secret = 'replace-with-a-long-random-secret'

const contact = defineForm({
  id: 'contact',
  fields: [
    { name: 'email', type: 'email', label: 'Email', required: true },
    { name: 'message', type: 'textarea', label: 'Message', max: 2000 },
  ],
  antispam: { honeypot: 'website', minFillMs: 2000 },
})
if (!contact.ok) throw new Error(contact.error[0]?.message)

// When you render the form: put this token in a hidden field.
const renderToken = await issueRenderToken(secret, Date.now())

// When the form comes back:
const result = await recordSubmission({
  form: contact.value,
  raw: { email: 'ada@example.com', message: 'Hello' },
  store: createDbSubmissionStore(db),
  antispam: { secret, renderToken, now: Date.now() },
})
if (!result.ok) console.log(result.error) // one entry for each invalid field
```

Create the tables with your migration tool from the exported `formsSchema`. PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

## Limits

- A suspicious submission is stored with `spam: true`, not dropped. Lists leave it out unless you ask for it.
- There is no built-in captcha. Pass a `ChallengeAdapter` for the one you use.
- Check who may read submissions before you call the store.
