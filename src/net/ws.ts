import type { Link } from './transport.ts';

export async function lanServerAvailable(): Promise<boolean> { return false; }
export async function wsHostAcceptor(_onLink: (l: Link) => void): Promise<() => void> { throw new Error('not available'); }
export async function wsJoin(): Promise<Link> { throw new Error('not available'); }
