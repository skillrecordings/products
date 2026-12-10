const {isSameOriginJsonPost} = require('./is-same-origin-json-post')

const originalNodeEnv = process.env.NODE_ENV

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv
})

it.each([
  ['production', 'course.example', 'https://course.example', true],
  [
    'production',
    'course-feature.vercel.app',
    'https://course-feature.vercel.app',
    true,
  ],
  [
    'production',
    'course-feature.vercel.app',
    'http://course-feature.vercel.app',
    false,
  ],
  ['production', 'localhost:3021', 'http://localhost:3021', false],
  ['development', 'localhost:3021', 'http://localhost:3021', true],
  ['development', 'localhost:3021', 'https://localhost:3021', false],
  ['development', 'course.example', 'http://course.example', false],
])(
  'checks %s authority %s against %s (allowed: %s)',
  (environment, host, origin, allowed) => {
    process.env.NODE_ENV = environment
    expect(
      isSameOriginJsonPost({
        method: 'POST',
        headers: {
          host,
          origin,
          'content-type': 'application/json',
          'x-forwarded-host': 'untrusted.example',
          'x-forwarded-proto': 'http',
        },
      }),
    ).toBe(allowed)
  },
)
