# @openprim/ai

## 0.1.0

- Initial npm release under the `@openprim` scope.

## Before the npm release

### 0.6.0

#### Minor Changes

- 9e25c85: Add opt-in JSON generation capability admission and Google MIME mapping, with sanitized invalid-JSON response rejection. Host schema validation remains separate.

### 0.5.0

#### Minor Changes

- c841ac2: Use the official Google generateContent REST API inside the existing AI adapter without a Google SDK peer. Preserve text/image mapping, rich response validation, cancellation, deadlines and sanitized errors, with one bounded HTTP request and offline transport conformance tests.

### 0.4.0

#### Minor Changes

- 095e0bd: Add optional generation cancellation/deadlines and a rich response operation with truthful completion, safety, model provenance and nullable usage metadata. Preserve legacy call types, reject unknown legacy usage safely, and retain raw reasoning, total, cache and tool token observations without claiming billing completeness.
  
  Qualify the Google generation adapter against the real `@google/genai@2.18.0` transport and pin that peer version to enforce cancellation across asynchronous preprocessing. Earlier SDK versions must be upgraded before using these generation controls.

### 0.3.0

#### Minor Changes

- 6fabbe2: Harden shared evaluation policy and explicit Cloudflare REST transport. Add the privacy-safe comments decision bridge, bounded classifier control and atomic snapshot reclassification. Remove the pre-1.0 AiClassifyClient/aiModerator exports in favor of the shared evaluation adapter.

### 0.2.1

#### Patch Changes

- 867edd1: Use portable manual redirect handling for native System One and Vercel evaluation requests. Redirect responses remain typed nonretryable failures, with body cancellation and no credential forwarding or hidden second request.

### 0.2.0

#### Minor Changes

- f1aa475: Add a model-independent native System One evaluation adapter with Noul normalization, explicit trusted host configuration and shared bounded response/cancellation machinery. Model admission, credentials, quotas and funding remain host-owned.

### 0.1.0

#### Minor Changes

- 85b4586: Add model-independent structured evaluation contracts, strict bounded input/result validation, capability metadata and operation-aware dispatch through the existing adapter registry. Keep generation and evaluation separate, with raw token-only usage.
  
  Provide a single model-independent Vercel evaluation protocol adapter and an evaluation double through the existing mock subpath. Validate full probability distributions, preserve missing confidence/usage, reject fallback routing, and abort the real transport on cancellation or deadline without automatic retries.

### 0.0.2

#### Patch Changes

- 801cad3: Preserve adopter compatibility while validating the modernization against newer peer majors: Google GenAI 1/2, Cloudflare Workers types 4/5, ioredis 5/6, Postmark 4/5, and web-vitals 4-6. The implementation remains compatible with both the previous supported peer line and the newly tested line instead of forcing an unnecessary breaking peer floor.

### 0.0.1

#### Patch Changes

- d72b1ba: Initial publish — first versioned release.
