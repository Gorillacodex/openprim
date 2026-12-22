# @openprim/auth-react

React hooks for sign-in, sign-up and password reset, with role and capability gates.

```sh
npm install @openprim/auth-react react react-dom
```

```tsx
import { AuthProvider, RequireCapability, useCurrentUser, useSignIn, type AuthClient } from '@openprim/auth-react'

export function Account({ client }: { client: AuthClient }) {
  return (
    <AuthProvider client={client}>
      <SignIn />
      <RequireCapability capability="post:write" fallback={<p>You cannot write posts.</p>}>
        <a href="/posts/new">New post</a>
      </RequireCapability>
    </AuthProvider>
  )
}

function SignIn() {
  const { user } = useCurrentUser()
  const { signIn, pending, error } = useSignIn()
  if (user) return <p>You are signed in.</p>
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        // A failure is also in `error`, so the rejection needs no second handler.
        signIn({ email: String(form.get('email')), password: String(form.get('password')) }).catch(() => {})
      }}
    >
      <input name="email" type="email" aria-label="Email" required />
      <input name="password" type="password" aria-label="Password" required />
      <button disabled={pending}>Sign in</button>
      {error && <p role="alert">{error.message}</p>}
    </form>
  )
}
```

You write the `AuthClient`: each method calls a route on your server. [`@openprim/auth`](https://www.npmjs.com/package/@openprim/auth) has the server side.

## Limits

`RequireRole` and `RequireCapability` only hide elements. Check the permission again on the server.
