import useMediaQuery from '@mui/material/useMediaQuery';

// Phones and small tablets: a narrow window, or a phone on its side, which can
// be 930px wide. The same condition as the `phone` screen in tailwind.config.js.
export const PHONE_QUERY = '(max-width: 899.95px), (max-height: 500px) and (hover: none) and (pointer: coarse)';
const DESK_QUERY = '(min-width: 900px) and (min-height: 500.02px), (min-width: 900px) and (hover: hover), (min-width: 900px) and (pointer: fine)';

export const isPhone = () => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches;
export const usePhone = () => useMediaQuery(PHONE_QUERY, { noSsr: true });

// Phones scroll the area between the header and the bar, the desktop the window.
export const scrollToTop = () => {
    window.scrollTo(0, 0);
    document.querySelector('.app-main')?.scrollTo(0, 0);
};

// `md` in the MUI theme means "not a phone" too, so every { xs, md } value and
// every phone rule in mobile.css switch at the same moment.
export function phoneBreakpoints(theme) {
    const { up, down } = theme.breakpoints;
    theme.breakpoints.up = (key) => (key === 'md' ? `@media ${DESK_QUERY}` : up(key));
    theme.breakpoints.down = (key) => (key === 'md' ? `@media ${PHONE_QUERY}` : down(key));
    return theme;
}
