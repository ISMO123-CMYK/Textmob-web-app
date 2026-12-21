import React from 'react';
import { Text as NativeText, StyleSheet, type TextProps } from 'react-native';
import { useFonts } from 'expo-font';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { Inter_800ExtraBold } from '@expo-google-fonts/inter/800ExtraBold';
import { Inter_900Black } from '@expo-google-fonts/inter/900Black';

const faces = { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold, Inter_900Black };
const loaded = React.createContext(false);

export function Typography({ children }: React.PropsWithChildren) {
  const [ready] = useFonts(faces);
  return <loaded.Provider value={ready}>{children}</loaded.Provider>;
}

const names = Object.keys(faces);
// Use the actual weight file on both iOS and Android. Preserve explicit
// families (monospace, emoji) and inheritance inside rich text.
export const Text = React.forwardRef<NativeText, TextProps>(({ style, ...props }, ref) => {
  const ready = React.useContext(loaded);
  const flat = StyleSheet.flatten(style);
  const weight = flat?.fontWeight;
  const index = weight === 'bold' ? 3 : Math.max(0, Math.min(5, Math.round(Number(weight) / 100) - 4));
  const face = ready && !flat?.fontFamily && (weight || flat?.fontSize)
    ? { fontFamily: names[index] || names[0], fontWeight: 'normal' as const } : null;
  return <NativeText ref={ref} {...props} style={[style, face]} />;
});
