import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

// The reading font is forced on every element that is not marked `font-mono`
// (index.css, "Font Family Classes"). A formula is built from typefaces of its
// own, so its parts are marked too; blocks.css takes the mono face back off.
// A formula that stands on its own becomes a div, which MessageContent lets
// scroll sideways.
const fitPage = () => (tree) => {
    const visit = (node, inFormula) => {
        const names = node.properties?.className || [];
        const formula = inFormula || names.includes('katex');
        if (names.includes('katex-display')) node.tagName = 'div';
        if (formula && node.properties) node.properties.className = [...names, 'font-mono'];
        node.children?.forEach(child => visit(child, formula));
    };
    visit(tree, false);
};

// strict:false → ignore unknown LaTeX commands instead of dropping a hard
// "ParseError" in red across the page; output:'html' keeps the DOM small
// (no MathML twin tree we don't display).
export default {
    remark: remarkMath,
    rehype: [[rehypeKatex, { strict: false, output: 'html', throwOnError: false }], fitPage],
};
