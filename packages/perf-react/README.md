# @openprim/perf-react

Measures Core Web Vitals in your React app.

More on the package page: [openprim.net/packages/perf-react](https://openprim.net/packages/perf-react)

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

It reports LCP, INP, CLS, FCP and TTFB. Outside React, call `reportWebVitals(reporter)`. You'll need an endpoint that receives the numbers. `route` is the page where reporting started.
