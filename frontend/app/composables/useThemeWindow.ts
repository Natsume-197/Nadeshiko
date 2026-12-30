/** Whether the window of the themes is open. It is opened from the header and drawn by the layout, so it stays from one page
 * to the next. */
export const useThemeWindow = () => useState('nd-theme-window', () => false);
