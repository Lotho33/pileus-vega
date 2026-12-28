// react-native-web ships no types; on the web build it stands in for
// react-native, so it has react-native's, plus its own escape hatch.
declare module 'react-native-web' {
  export * from 'react-native';
  export function unstable_createElement(type: string, props: any): any;
}
declare module 'react-native-web/dist/exports/Text/TextAncestorContext';
