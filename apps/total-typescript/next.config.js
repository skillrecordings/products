const path = require('path')

/** @type {import('next').NextConfig} */
const withMDX = require('@next/mdx')({
  extension: /\.mdx?$/,
  options: {
    providerImportSource: '@mdx-js/react',
  },
})

const {withAxiom} = require('next-axiom')

const {withSentryConfig} = require('@sentry/nextjs')

// Sentry is off while this is unset. Before turning it on, add the cleaner from
// badass-courses/ai-hero: apps/ai-hero/src/lib/telemetry-secrets.ts
const sentryWebpackPluginOptions = process.env.SENTRY_AUTH_TOKEN && {
  // Additional config options for the Sentry Webpack plugin. Keep in mind that
  // the following options are set automatically, and overriding them is not
  // recommended:
  //   release, url, org, project, authToken, configFile, stripPrefix,
  //   urlPrefix, include, ignore
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: true, // Suppresses all logs
  // For all available options, see:
  // https://github.com/getsentry/sentry-webpack-plugin#options.
}

const IMAGE_HOST_DOMAINS = [
  `res.cloudinary.com`,
  `d2eip9sf3oo6c2.cloudfront.net`,
  `cdn.sanity.io`,
  `image.mux.com`,
  process.env.NEXT_PUBLIC_HOST,
]

// The code highlighter reads its colors and languages from files that tracing
// doesn't find. Without them it downloads them while a reader waits.
const highlighter = path.relative(
  __dirname,
  path.resolve(
    require.resolve('@code-hike/lighter', {
      paths: [require.resolve('@code-hike/mdx')],
    }),
    '../..',
  ),
)

/**
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  outputFileTracingIncludes: {
    '/api/trpc/*': [
      `${highlighter}/themes/dark-plus.json`,
      `${highlighter}/grammars/*.json`,
    ],
  },
  transpilePackages: ['@skillrecordings/skill-lesson', '@skillrecordings/ui'],
  pageExtensions: ['js', 'jsx', 'ts', 'tsx', 'md', 'mdx'],
  eslint: {ignoreDuringBuilds: true},
  experimental: {scrollRestoration: true, mdxRs: true},
  productionBrowserSourceMaps: true,
  reactStrictMode: true,
  staticPageGenerationTimeout: 180,
  rewrites: async () => [
    {
      source: '/typescript-go-rewrite',
      destination: '/typescript-announces-go-rewrite',
    },
  ],
  images: {
    remotePatterns: [
      ...IMAGE_HOST_DOMAINS.map((domain) => ({
        protocol: 'https',
        hostname: domain,
      })),
      {
        protocol: 'http',
        hostname: 'localhost',
      },
    ],
  },
  async redirects() {
    return []
  },
  webpack: (config, {dev, isServer, webpack, nextRuntime}) => {
    config.module.rules.push({
      test: /\.node$/,
      use: [
        {
          loader: 'nextjs-node-loader',
          options: {
            outputPath: config.output.path,
          },
        },
      ],
    })
    return config
  },
}

const configWithPlugins = withAxiom(withMDX(nextConfig))

if (sentryWebpackPluginOptions) {
  module.exports = withSentryConfig(
    configWithPlugins,
    sentryWebpackPluginOptions,
  )
} else {
  module.exports = configWithPlugins
}
