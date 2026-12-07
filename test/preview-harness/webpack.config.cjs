// Bundles the preview harness with React included (unlike the extension, which gets React from
// Paratext 10). Usage: npx webpack --config test/preview-harness/webpack.config.cjs --env out=<dir>
const path = require('path');

module.exports = (env) => ({
  mode: 'production',
  target: 'web',
  entry: path.resolve(__dirname, 'harness.tsx'),
  output: { path: path.resolve(env.out), filename: 'harness.js' },
  resolve: { extensions: ['.tsx', '.ts', '.mjs', '.js'] },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: {
          loader: 'swc-loader',
          options: {
            jsc: {
              parser: { syntax: 'typescript', tsx: true },
              transform: { react: { runtime: 'automatic' } },
            },
          },
        },
      },
    ],
  },
  performance: { hints: false },
});
