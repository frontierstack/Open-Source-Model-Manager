import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

// strict:false → ignore unknown LaTeX commands instead of dropping a hard
// "ParseError" in red across the page; output:'html' keeps the DOM small
// (no MathML twin tree we don't display).
export default {
    remark: remarkMath,
    rehype: [rehypeKatex, { strict: false, output: 'html', throwOnError: false }],
};
