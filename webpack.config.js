const path = require("path");
const webpack = require("webpack");
const packageJson = require("./package.json");
const TerserPlugin = require("terser-webpack-plugin");
const CopyWebpackPlugin = require("copy-webpack-plugin");

module.exports = (env, argv) => {
  const isProduction = argv.mode === "production";
  // webpack builds for production when --mode is omitted, so require development explicitly.
  const fprPreview =
    argv.mode === "development" && (env?.fprPreview === true || env?.fprPreview === "true");

  return {
    entry: "./src/js/index.js",
    cache: {
      type: "filesystem",
      cacheDirectory: path.resolve(__dirname, ".webpack-cache"),
      buildDependencies: {
        config: [__filename],
        packageLock: ["./package-lock.json"],
      },
    },
    output: {
      filename: "[name].js",
      chunkFilename: "[name].[chunkhash].js",
      path: path.resolve(__dirname, "dist"),
      globalObject: "this",
      clean: true,
    },
    plugins: [
      new webpack.DefinePlugin({
        "process.env.VERSION": JSON.stringify(packageJson.version),
        // Explicit development-only snapshot mode for testing inside Curate.
        "process.env.FPR_PREVIEW_REGISTRY": fprPreview
          ? JSON.stringify(require("./preview/fpr-registry.json"))
          : "null",
      }),

      new CopyWebpackPlugin({
        patterns: [
          {
            from: path.resolve(__dirname, "node_modules/spark-md5/spark-md5.js"),
            to: path.resolve(__dirname, "dist/spark-md5.js"),
          },
          {
            // Changelog content, deployed next to main.js so the bundle can
            // fetch it at runtime from its own published directory (latest/ or a
            // versioned tag dir). Edit + push this file to update release notes
            // with no code change. See core/changelogModifier.js.
            from: path.resolve(__dirname, "changelog.json"),
            to: path.resolve(__dirname, "dist/changelog.json"),
          },
        ],
      }),
    ],
    resolve: {
      extensions: [".js", ".jsx"],
    },
    module: {
      rules: [
        {
          test: /\.(js|jsx)$/,
          exclude: /node_modules\/(?!(@material\/web|lit|vest)\/).*/,
          use: {
            loader: "babel-loader",
            options: {
              presets: ["@babel/preset-env", ["@babel/preset-react", { runtime: "classic" }]],
              // Add cacheDirectory for faster rebuilds in development
              cacheDirectory: true,
            },
          },
        },
        {
          // pdfjs-dist ships ESM that references import.meta.url; we bundle to a
          // classic script, so strip it. See webpack.import-meta-mjs.loader.js.
          test: /pdfjs-dist[\\/].*\.mjs$/,
          use: path.resolve(__dirname, "webpack.import-meta-mjs.loader.js"),
        },
        {
          // openjpeg.wasm is inlined as a base64 data URL rather than emitted as
          // a file. The bundle is served from penwern.github.io while the app runs
          // on the Curate host, and the deployed CSP is connect-src 'self', so a
          // fetch for the wasm from our own origin would be blocked in production.
          // Inlining removes the fetch entirely. 250KB raw, ~334KB base64, and it
          // lands in the lazily-imported pdf viewer chunk, not main.js.
          test: /pdfjs-dist[\\/]wasm[\\/]openjpeg\.wasm$/,
          type: "asset/inline",
        },
        {
          test: /\.worker\.js$/,
          include: [path.resolve(__dirname, "src/js/workers")],
          use: {
            loader: "worker-loader",
            options: {
              filename: "[name].[hash].worker.js",
            },
          },
        },
      ],
    },
    optimization: {
      minimize: isProduction,
      minimizer: isProduction ? [new TerserPlugin()] : [],
    },
    // Add watchOptions at the top level
    watchOptions: {
      ignored: [
        "**/node_modules/**",
        "**/dist/**",
        "**/build/**",
        "**/.git/**",
        "**/.webpack-cache/**",
        "**/coverage/**",
        "**/.vscode/**",
        "**/.idea/**",
        "**/logs/**",
        "**/*.log",
        "**/tmp/**",
        "**/temp/**",
        "**/.claude/**",
      ],
      aggregateTimeout: 300,
      poll: false,
    },
    devServer: {
      static: {
        directory: path.join(__dirname, "dist"),
      },
      host: "0.0.0.0", // Listen on all network interfaces
      port: 6900,
      hot: true,
      liveReload: true,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, PATCH, OPTIONS",
        "Access-Control-Allow-Headers": "X-Requested-With, content-type, Authorization",
        "Cross-Origin-Resource-Policy": "cross-origin",
      },
      allowedHosts: "all", // Allow connections from any host
      client: {
        webSocketURL: {
          hostname: "localhost", // Connect to local dev server
          port: 6900,
          protocol: "ws", // Use ws:// for local development
          pathname: "/ws",
        },
        overlay: {
          errors: true,
          warnings: false,
          runtimeErrors: (error) => {
            // Ignore benign ResizeObserver errors that occur during Lit component updates
            if (error.message && error.message.includes("ResizeObserver loop")) {
              return false;
            }
            return true;
          },
        },
      },
    },
  };
};
