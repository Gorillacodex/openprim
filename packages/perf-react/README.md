# @openprim/perf-react

Reports Core Web Vitals from a React app.

```sh
npm install @openprim/perf-react web-vitals react react-dom
```

```tsx
import { WebVitalsBeacon, type VitalsReporter } from '@openprim/perf-react'

const reporter: VitalsReporter = {
  report: ({ name, value, rating, route }) => {
    // The route includes the query string and the hash. Remove them if they can hold private data.
    const path = route.split(/[?#]/)[0]
    navigator.sendBeacon('/api/vitals', JSON.stringify({ name, value, rating, path }))
  },
}

export function App() {
  return <WebVitalsBeacon reporter={reporter} />
}
```

It reports LCP, INP, CLS, FCP and TTFB. Outside React, call `reportWebVitals(reporter)`.

## Limits

- You build the service that receives the numbers.
- The route is read once, when reporting starts. Later navigation inside a single-page app keeps the first route.
