import { Component } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button, EmptyState } from './ui';

// Keeps a rendering error, or a page chunk that no longer exists after a new release, from blanking
// the whole app. Set `key` to the route so moving to another page clears the error.
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <EmptyState
        icon={AlertTriangle}
        title="This page couldn't be displayed"
        message="Your saved notes are safe. Reloading usually fixes this, especially right after an update."
        action={<Button icon={RotateCcw} onClick={() => window.location.reload()}>Reload</Button>}
      />
    );
  }
}
