// Merged into JupyterLab's labextension build (package.json `jupyterlab.webpackConfig`).
// Gives the imported VS Code recorder helpers a `Buffer.byteLength` in the browser, scoped to
// this bundle: see src/shims/buffer.ts. Remove it with that file.
const path = require('node:path');
const webpack = require('webpack');

module.exports = {
  plugins: [
    new webpack.ProvidePlugin({
      Buffer: [path.resolve(__dirname, 'lib/shims/buffer.js'), 'Buffer'],
    }),
  ],
};
