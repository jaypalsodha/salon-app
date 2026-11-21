import { Redirect } from 'expo-router';

/** Old dashboard URL — desk is now Today + Day close tabs. */
export default function OwnerDashboardRedirect() {
  return <Redirect href="/owner/desk" />;
}
