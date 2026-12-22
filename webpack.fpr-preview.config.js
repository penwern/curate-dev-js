const path = require("path");
const base = require("./webpack.config.js");

module.exports = (env, argv) => {
  const config = base(env, argv);
  config.entry = "./preview/fpr-preview.js";
  config.output.path = path.resolve(__dirname, "dist-fpr-preview");
  config.devServer.port = 6901;
  config.devServer.static = [
    {
      directory: path.resolve(__dirname, "preview"),
      staticOptions: { index: "fpr-preview.html" },
    },
    { directory: path.resolve(__dirname, "src/css"), publicPath: "/styles" },
  ];
  config.devServer.client.webSocketURL.port = 6901;
  return config;
};
