import { useNavigate } from 'react-router-dom';
import { Info } from 'lucide-react';
import { Button, Notice } from './ui';
import { useAuth } from '../context/AuthContext';

// Shown inside the app while a shared demo account is signed in.
export default function DemoBanner() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  if (!user?.isDemo) return null;
  const signUp = async () => {
    await logout();
    navigate('/register');
  };
  return (
    <div className="px-4 pt-3 sm:px-6">
      <Notice
        tone="warning"
        icon={Info}
        action={<Button size="sm" variant="secondary" onClick={signUp}>Create my own account</Button>}
      >
        Shared demo account: other visitors can see your changes, and it’s reset daily.
      </Notice>
    </div>
  );
}
