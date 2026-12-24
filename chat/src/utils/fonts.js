/**
 * The fonts a user can pick (Settings, Look). `id` is what is saved and what
 * the class `font-family-<id>` on <body> is named after (index.css);
 * fontLoader.js knows which ones have to be fetched first. `css` draws a name
 * in its own font in the list.
 */
export const FONT_GROUPS = [
    {
        label: 'Sans serif',
        fonts: [
            { id: 'system', label: 'System default', css: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' },
            { id: 'inter', label: 'Inter', css: '"Inter", sans-serif' },
            { id: 'roboto', label: 'Roboto', css: '"Roboto", sans-serif' },
            { id: 'opensans', label: 'Open Sans', css: '"Open Sans", sans-serif' },
            { id: 'lato', label: 'Lato', css: '"Lato", sans-serif' },
            { id: 'poppins', label: 'Poppins', css: '"Poppins", sans-serif' },
            { id: 'nunito', label: 'Nunito', css: '"Nunito", sans-serif' },
            { id: 'sourcesans', label: 'Source Sans Pro', css: '"Source Sans 3", "Source Sans Pro", sans-serif' },
            { id: 'dmsans', label: 'DM Sans', css: '"DM Sans", sans-serif' },
            { id: 'worksans', label: 'Work Sans', css: '"Work Sans", sans-serif' },
            { id: 'plusjakarta', label: 'Plus Jakarta Sans', css: '"Plus Jakarta Sans", sans-serif' },
            { id: 'lexend', label: 'Lexend', css: '"Lexend", sans-serif' },
            { id: 'outfit', label: 'Outfit', css: '"Outfit", sans-serif' },
            { id: 'spacegrotesk', label: 'Space Grotesk', css: '"Space Grotesk", sans-serif' },
            { id: 'ibmplex', label: 'IBM Plex Sans', css: '"IBM Plex Sans", sans-serif' },
            { id: 'manrope', label: 'Manrope', css: '"Manrope", sans-serif' },
            { id: 'urbanist', label: 'Urbanist', css: '"Urbanist", sans-serif' },
            { id: 'sora', label: 'Sora', css: '"Sora", sans-serif' },
            { id: 'atkinson', label: 'Atkinson Hyperlegible', css: '"Atkinson Hyperlegible", sans-serif' },
            { id: 'geist', label: 'Geist', css: '"Geist", sans-serif' },
            { id: 'figtree', label: 'Figtree', css: '"Figtree", sans-serif' },
            { id: 'onest', label: 'Onest', css: '"Onest", sans-serif' },
            { id: 'rubik', label: 'Rubik', css: '"Rubik", sans-serif' },
            { id: 'quicksand', label: 'Quicksand', css: '"Quicksand", sans-serif' },
            { id: 'comfortaa', label: 'Comfortaa', css: '"Comfortaa", sans-serif' },
            { id: 'overpass', label: 'Overpass', css: '"Overpass", sans-serif' },
            { id: 'karla', label: 'Karla', css: '"Karla", sans-serif' },
            { id: 'assistant', label: 'Assistant', css: '"Assistant", sans-serif' },
            { id: 'exo2', label: 'Exo 2', css: '"Exo 2", sans-serif' },
            { id: 'barlow', label: 'Barlow', css: '"Barlow", sans-serif' },
            { id: 'publicsans', label: 'Public Sans', css: '"Public Sans", sans-serif' },
            { id: 'redhatdisplay', label: 'Red Hat Display', css: '"Red Hat Display", sans-serif' },
            { id: 'readexpro', label: 'Readex Pro', css: '"Readex Pro", sans-serif' },
        ],
    },
    {
        label: 'Serif',
        fonts: [
            { id: 'merriweather', label: 'Merriweather', css: '"Merriweather", serif' },
            { id: 'playfair', label: 'Playfair Display', css: '"Playfair Display", serif' },
            { id: 'georgia', label: 'Georgia', css: 'Georgia, serif' },
            { id: 'crimsonpro', label: 'Crimson Pro', css: '"Crimson Pro", serif' },
            { id: 'librebaskerville', label: 'Libre Baskerville', css: '"Libre Baskerville", serif' },
            { id: 'lora', label: 'Lora', css: '"Lora", serif' },
            { id: 'sourceserpro', label: 'Source Serif Pro', css: '"Source Serif 4", "Source Serif Pro", serif' },
        ],
    },
    {
        label: 'Monospace',
        fonts: [
            { id: 'jetbrains', label: 'JetBrains Mono', css: '"JetBrains Mono", monospace' },
            { id: 'firacode', label: 'Fira Code', css: '"Fira Code", monospace' },
            { id: 'consolas', label: 'Consolas', css: 'Consolas, monospace' },
            { id: 'spacemono', label: 'Space Mono', css: '"Space Mono", monospace' },
            { id: 'ubuntumono', label: 'Ubuntu Mono', css: '"Ubuntu Mono", monospace' },
            { id: 'anonymouspro', label: 'Anonymous Pro', css: '"Anonymous Pro", monospace' },
            { id: 'cascadiacode', label: 'Cascadia Code', css: '"Cascadia Code", monospace' },
            { id: 'victormono', label: 'Victor Mono', css: '"Victor Mono", monospace' },
            { id: 'geistmono', label: 'Geist Mono', css: '"Geist Mono", monospace' },
            { id: 'sourcecodepro', label: 'Source Code Pro', css: '"Source Code Pro", monospace' },
            { id: 'intelone', label: 'Intel One Mono', css: '"Intel One Mono", monospace' },
            { id: 'inconsolata', label: 'Inconsolata', css: '"Inconsolata", monospace' },
            { id: 'martianmono', label: 'Martian Mono', css: '"Martian Mono", monospace' },
        ],
    },
];

export const FONTS = FONT_GROUPS.flatMap((g) => g.fonts);
export const fontById = (id) => FONTS.find((f) => f.id === id) || FONTS[0];
