import React, { useState } from 'react';
import { Pressable, TextInput, View, type TextInputProps } from 'react-native';
import Ionicons from '@expo/vector-icons/build/Ionicons';

export default function PasswordInput({ style, ...props }: TextInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <View>
      <TextInput
        {...props}
        style={[style, { paddingRight: 52 }]}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={visible ? 'Hide password' : 'Show password'}
        onPress={() => setVisible(value => !value)}
        style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 48, alignItems: 'center', justifyContent: 'center' }}
      >
        <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={21} color={props.placeholderTextColor ?? '#707789'} />
      </Pressable>
    </View>
  );
}
