/**
 * Presets affect the paper and its surroundings independently of the host theme.
 */
export const THEMES = [
  {
    colors: ['#81b7ff', '#b7f5dc'],
    dark: false,
    name: 'sea',
    paper: '#fff',
    radius: 16,
  },
  {
    colors: ['#334fc2', '#8f89fe', '#72e0ed'],
    dark: true,
    name: 'aurora',
    paper: '#111b32',
    radius: 12,
  },
  {
    colors: ['#ffdb92', '#ff9a86', '#d794d7'],
    dark: false,
    name: 'sunset',
    paper: '#fffaf5',
    radius: 20,
  },
  { colors: ['#eaecef'], dark: false, name: 'paper', paper: '#fff', radius: 6 },
  { colors: ['#101319'], dark: true, name: 'ink', paper: '#20252c', radius: 8 },
  { colors: [], dark: false, name: 'transparent', paper: '#fff', radius: 16 },
  {
    colors: ['#ffb5ca', '#ffe0d3'],
    dark: false,
    name: 'blossom',
    paper: '#fffbfc',
    radius: 24,
  },
  {
    colors: ['#103e38', '#63aa87'],
    dark: true,
    name: 'forest',
    paper: '#112c28',
    radius: 14,
  },
  {
    colors: ['#dfc8a6'],
    dark: false,
    name: 'sand',
    paper: '#fff8e9',
    radius: 0,
  },
  {
    colors: ['#b7a4ef', '#efd3fa', '#c6dcff'],
    dark: false,
    name: 'lavender',
    paper: '#fcfaff',
    radius: 18,
  },
  {
    colors: ['#090e22', '#233b69'],
    dark: true,
    name: 'midnight',
    paper: '#121827',
    radius: 10,
  },
  {
    colors: ['#722b47', '#eb7950', '#ffbf77'],
    dark: true,
    name: 'ember',
    paper: '#321e22',
    radius: 16,
  },
] as const
