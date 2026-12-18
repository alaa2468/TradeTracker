import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { authenticate, currentToken, subscribe } from '@/services/account';
import { Button, ui } from './TradingUI';

export function AccountGate({ children }: { children: ReactNode }) {
  // Server-render a loading state until the sign-in form can receive input.
  const token = useSyncExternalStore<string | null>(subscribe, currentToken, () => null);
  if (token === null) return <View style={[ui.page, { alignItems: 'center', justifyContent: 'center' }]}>
    <Text style={ui.text}>Loading TradeTrack…</Text>
  </View>;
  return token ? <>{children}</> : <SignIn />;
}

function SignIn() {
  const [register, setRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await authenticate(register, email, password); }
    catch (e) { setError(e instanceof Error && e.name === 'Error' ? e.message : 'Cannot reach TradeTrack. Check your connection and the API server.'); }
    finally { setBusy(false); }
  }
  return <ScrollView style={ui.page} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 20 }}>
    <View style={[ui.card, { width: '100%', maxWidth: 420, alignSelf: 'center', gap: 14 }]}>
      <Text style={ui.value}>TradeTrack</Text>
      <Text style={ui.text}>{register ? 'Create your trading journal' : 'Sign in to your trading journal'}</Text>
      <TextInput style={ui.input} accessibilityLabel="Email" placeholder="Email" placeholderTextColor="#8b949e"
        keyboardType="email-address" autoComplete="email" autoCapitalize="none" autoCorrect={false} value={email} onChangeText={setEmail} />
      <TextInput style={ui.input} accessibilityLabel="Password" placeholder="Password (10–128 characters)" placeholderTextColor="#8b949e"
        secureTextEntry autoComplete={register ? 'new-password' : 'current-password'} maxLength={128} value={password}
        onChangeText={setPassword} onSubmitEditing={submit} />
      {!!error && <Text accessibilityRole="alert" style={ui.red}>{error}</Text>}
      <Button title={busy ? 'Please wait…' : register ? 'Register' : 'Sign in'} disabled={busy} onPress={submit} />
      <Button title={register ? 'Already registered? Sign in' : 'Create account'} secondary disabled={busy}
        onPress={() => { setRegister(!register); setError(''); }} />
    </View>
  </ScrollView>;
}
