const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const { join } = require('path');

module.exports = {
  output: {
    path: join(__dirname, '../../dist'),
    // dist also holds the Angular builds and TypeScript outputs.
    clean: { keep: file => !/^(?:main\.js(?:\.map)?|worker\.js(?:\.map)?|package(?:-lock)?\.json|assets(?:\/.*)?|database(?:\/.*)?)$/.test(file) },
    ...(process.env.NODE_ENV !== 'production' && {
      devtoolModuleFilenameTemplate: '[absolute-resource-path]',
    }),
  },
  plugins: [
    new NxAppWebpackPlugin({
      target: 'node',
      compiler: 'tsc',
      main: './src/main.ts',
      additionalEntryPoints: [
        { entryName: 'worker', entryPath: './src/worker.ts' },
      ],
      tsConfig: './tsconfig.app.json',
      assets: ["./src/assets", { input: "./database", glob: "schema.sql", output: "database" }],
      optimization: false,
      outputHashing: 'none',
      generatePackageJson: true,
      sourceMap: true,
    })
  ],
};
