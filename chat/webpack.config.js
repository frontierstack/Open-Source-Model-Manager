const path = require('path');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');

module.exports = {
    entry: './src/index.js',
    output: {
        path: path.resolve(__dirname, 'public'),
        filename: 'bundle.js',
        // Code loaded on demand. server.js stamps only bundle.js and styles.css
        // with a version, so these carry a content hash (16+ hex characters:
        // server.js lets browsers keep such files for good); '/' because the app is
        // also opened on deeper paths.
        chunkFilename: 'chunks/[name].[contenthash:20].js',
        publicPath: '/',
        // Remove the previous build's chunks and nothing else: public/ also
        // holds index.html and other files webpack does not write.
        clean: { keep: (file) => !/^chunks[\\/]/.test(file) },
    },
    module: {
        rules: [
            {
                test: /\.(js|jsx)$/,
                exclude: /node_modules/,
                use: {
                    loader: 'babel-loader',
                    options: {
                        presets: ['@babel/preset-env', '@babel/preset-react'],
                    },
                },
            },
            {
                test: /\.css$/,
                use: [
                    MiniCssExtractPlugin.loader,
                    'css-loader',
                    'postcss-loader',
                ],
            },
            // Emit the pdfjs worker as a separate asset so we can point
            // GlobalWorkerOptions.workerSrc at it. Without this rule webpack
            // tries to inline-bundle the worker into the main bundle and
            // pdfjs's runtime check throws "fake worker" errors.
            {
                test: /pdf\.worker(\.min)?\.m?js$/,
                type: 'asset/resource',
                generator: { filename: 'pdf.worker.[contenthash].mjs' },
            },
        ],
    },
    plugins: [
        new MiniCssExtractPlugin({
            filename: 'styles.css',
            chunkFilename: 'chunks/[name].[contenthash:20].css',
        }),
    ],
    resolve: {
        extensions: ['.js', '.jsx'],
    },
    performance: {
        hints: false,
        maxEntrypointSize: 2048000,
        maxAssetSize: 2048000,
    },
};
