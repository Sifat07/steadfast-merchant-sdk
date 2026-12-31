# Changelog

## [1.3.1](https://github.com/Sifat07/steadfast-merchant-sdk/compare/v1.3.0...v1.3.1) (2026-12-31)


### Continuous Integration

* publish to npm with trusted publishing ([#26](https://github.com/Sifat07/steadfast-merchant-sdk/issues/26)) ([8631975](https://github.com/Sifat07/steadfast-merchant-sdk/commit/8631975329497f434a5777a288b463f7b2e59164))

## [1.3.0](https://github.com/Sifat07/steadfast-merchant-sdk/compare/v1.2.0...v1.3.0) (2026-12-31)


### Features

* type pickup_request and user_update webhooks ([#24](https://github.com/Sifat07/steadfast-merchant-sdk/issues/24)) ([0ff0569](https://github.com/Sifat07/steadfast-merchant-sdk/commit/0ff0569c67a4bfb988180f82e5e4ab75cd91da57))

## [1.2.0](https://github.com/Sifat07/steadfast-merchant-sdk/compare/v1.1.0...v1.2.0) (2026-12-09)


### Features

* align with the API guide audit ([#22](https://github.com/Sifat07/steadfast-merchant-sdk/issues/22)) ([426f084](https://github.com/Sifat07/steadfast-merchant-sdk/commit/426f08489580dc1eb2a992f229ae4d7ce2892a76))

## [1.1.0](https://github.com/Sifat07/steadfast-merchant-sdk/compare/v1.0.0...v1.1.0) (2026-12-09)


### Features

* add dashboard totals, parcels by state and stats ([#20](https://github.com/Sifat07/steadfast-merchant-sdk/issues/20)) ([2370390](https://github.com/Sifat07/steadfast-merchant-sdk/commit/2370390a2334eb6f4bcebbd5ec6517ac51e786d3))

## [1.0.0](https://github.com/Sifat07/steadfast-merchant-sdk/compare/v0.1.2...v1.0.0) (2026-12-09)


### Documentation

* promise requireSignature stays opt-in through 1.x ([#16](https://github.com/Sifat07/steadfast-merchant-sdk/issues/16)) ([a28c54b](https://github.com/Sifat07/steadfast-merchant-sdk/commit/a28c54bdc5eed72a5ab0ab2690bb32bb1fb5b784))

## [0.1.2](https://github.com/Sifat07/steadfast-merchant-sdk/compare/v0.1.1...v0.1.2) (2026-10-11)


### Bug Fixes

* stop dropping webhook events on a missing type or signature mismatch ([#10](https://github.com/Sifat07/steadfast-merchant-sdk/issues/10)) ([e3cccdb](https://github.com/Sifat07/steadfast-merchant-sdk/commit/e3cccdb17db17c4d66ed1ec28dfe8e4904c63a39))
* time out stalled replies, and stop guessing at webhook ids and amounts ([#11](https://github.com/Sifat07/steadfast-merchant-sdk/issues/11)) ([4f583e9](https://github.com/Sifat07/steadfast-merchant-sdk/commit/4f583e9abb50c4e412ad4ea9b66d5c03ce2010fb))

## [0.1.1](https://github.com/Sifat07/steadfast-merchant-sdk/compare/v0.1.0...v0.1.1) (2026-10-02)


### Bug Fixes

* don't echo customer data in validation errors ([fe745be](https://github.com/Sifat07/steadfast-merchant-sdk/commit/fe745be9bcee68a2f6df7e37584cc14adebe810d))
* one invalid order no longer fails a whole bulk request ([fc136df](https://github.com/Sifat07/steadfast-merchant-sdk/commit/fc136df31e8be6c3d8f939dc5456671950f4fe0b))
* resolve ./webhooks types under node10 moduleResolution ([9046ce4](https://github.com/Sifat07/steadfast-merchant-sdk/commit/9046ce44058842fb61848be5627f44c3ceb59217))

## 0.1.0 (2026-10-02)

- Docs: full README (lifecycle, per-method reference, errors, webhooks, what is verified), runnable `examples/`, CONTRIBUTING.
- First version: all 18 endpoints from the 2026 API guide, signed webhooks, typed errors.
- Bulk create retries once with JSON-encoded `data` if Steadfast answers 400 to the documented array form.
- Never follows redirects (keys are custom headers fetch would forward); a non-JSON 2xx is retryable; webhook statuses pass through unchanged; `X-Signature` verified when present, required only with `requireSignature`.
