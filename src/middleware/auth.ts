import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { isLinkedDeviceToken, verifyLinkedDeviceToken } from '../lib/linkedDeviceAuth.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  linkedDeviceLabel?: string;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    if (isLinkedDeviceToken(token)) {
      const verified = await verifyLinkedDeviceToken(token);
      if (!verified) {
        res.status(401).json({ error: 'Unauthorized: Linked device expired or revoked' });
        return;
      }
      req.user = {
        uid: verified.uid,
        email: verified.email,
      } as DecodedIdToken;
      req.linkedDeviceLabel = verified.deviceLabel;
      next();
      return;
    }
    req.user = await adminAuth.verifyIdToken(token);
    next();
  } catch (error) {
    console.error('Error verifying auth token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};
