'use client';

// [AUTH] Password field with a show/hide (eye) button. Takes the same props
// as <input>; `wrapperClassName` carries outer spacing (e.g. "mb-5").

import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { wrapperClassName?: string; wrapperStyle?: React.CSSProperties };

export default function PasswordInput({ wrapperClassName, wrapperStyle, className, style, ...props }: Props) {
  const [show, setShow] = useState(false);
  return (
    <div className={`relative ${wrapperClassName || ''}`} style={{ position: 'relative', ...wrapperStyle }}>
      <input {...props} type={show ? 'text' : 'password'} className={className} style={{ ...style, paddingRight: 38 }} />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? 'Hide password' : 'Show password'}
        title={show ? 'Hide password' : 'Show password'}
        style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', padding: 4, cursor: 'pointer', color: 'inherit', opacity: 0.6, display: 'flex' }}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}
