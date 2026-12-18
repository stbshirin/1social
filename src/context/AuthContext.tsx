import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  updateProfile,
} from 'firebase/auth';
import {
  doc,
  setDoc,
  serverTimestamp,
  onSnapshot,
} from 'firebase/firestore';
import { ref as rtdbRef, update as rtdbUpdate } from 'firebase/database';
import { auth, db, rtdb } from '../firebase/config';
import { UserProfile } from '../types';
import {
  getSocialUserDocRef,
  fetchSocialUserProfile,
  createSocialUserProfile,
  updateSocialUserProfile,
} from '../services/userService';
import { setExplicitOffline } from '../services/presenceService';
import { requestFCMToken, removeFCMToken } from '../services/fcmService';

export interface AuthNotice {
  type: 'success' | 'error';
  message: string;
}

interface AuthContextType {
  currentUser: User | null;
  userProfile: UserProfile | null;
  isAdmin: boolean;
  isMainAdmin: boolean;
  loading: boolean;
  isLoggingOut: boolean;
  authNotice: AuthNotice | null;
  clearAuthNotice: () => void;
  tokenServiceDisabled: boolean;
  signUpWithEmail: (email: string, pass: string, name: string, username: string) => Promise<void>;
  logInWithEmail: (email: string, pass: string) => Promise<void>;
  logInWithGoogle: () => Promise<void>;
  logOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  updateUserProfile: (data: Partial<UserProfile>) => Promise<void>;
  requestPushPermissions: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Authoritative Main Admin UID and Email configuration
export const MAIN_ADMIN_UID = 'UI28ofvzB7cjNJvCG0DvYgbCu9J3';
export const ADMIN_EMAIL = 'stb.shirin@gmail.com';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [isLoggingOut, setIsLoggingOut] = useState<boolean>(false);
  const isLoggingOutRef = useRef<boolean>(false);
  const [authNotice, setAuthNotice] = useState<AuthNotice | null>(null);
  const [tokenServiceDisabled, setTokenServiceDisabled] = useState<boolean>(false);

  const clearAuthNotice = () => setAuthNotice(null);

  useEffect(() => {
    if (!authNotice) return;
    const timer = setTimeout(() => setAuthNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [authNotice]);

  /**
   * Sync or create user profile specifically at the separate socialApp paths
   * (socialApp/users/{firebaseAuthUID} and socialApp_users/{firebaseAuthUID})
   * Does NOT import old user profile data from the legacy users collection.
   */
  const syncSocialUserProfile = async (user: User, extraName?: string, extraUsername?: string) => {
    // Strict Main Admin check based on Firebase Auth UID UI28ofvzB7cjNJvCG0DvYgbCu9J3
    const isUserAdmin = user.uid === MAIN_ADMIN_UID || user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    setIsAdmin(isUserAdmin);

    const generatedUsername =
      extraUsername ||
      user.email?.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') ||
      `user_${user.uid.slice(0, 5)}`;

    const fallbackProfile: UserProfile = {
      id: user.uid,
      uid: user.uid,
      email: user.email || '',
      displayName: extraName || user.displayName || generatedUsername,
      username: generatedUsername,
      photoURL: user.photoURL || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.uid}`,
      coverURL: 'https://images.unsplash.com/photo-1707343843437-caacff5cfa74?w=1200&auto=format&fit=crop&q=80',
      bio: 'Hey there! I am using 1 social.',
      location: '',
      website: '',
      role: isUserAdmin ? 'admin' : 'user',
      isVerified: false,
      isSuspended: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      // Check if separate socialApp profile already exists
      const existingProfile = await fetchSocialUserProfile(user.uid);

      if (!existingProfile) {
        // Create new separate profile for this new application
        await createSocialUserProfile(user.uid, fallbackProfile);

        if (isUserAdmin) {
          try {
            const adminRef = doc(db, 'admins', user.uid);
            await setDoc(
              adminRef,
              {
                email: user.email,
                role: 'superadmin',
                grantedAt: serverTimestamp(),
              },
              { merge: true }
            );
          } catch (e) {
            console.warn('Admin record write notice:', e);
          }
        }

        setUserProfile(fallbackProfile);
      } else {
        const adminCheck = isUserAdmin || existingProfile.role === 'admin';
        setUserProfile(existingProfile);
        setIsAdmin(adminCheck);
      }
    } catch (error) {
      console.warn('Profile sync fallback active (operating with optimistic user profile):', error);
      // Ensure user profile is immediately available in UI even if temporarily offline
      setUserProfile((prev) => prev || fallbackProfile);
    }
  };

  useEffect(() => {
    let unsubscribeProfile: (() => void) | null = null;
    let isMounted = true;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      if (!isMounted) return;

      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }

      setCurrentUser(user);
      if (user) {
        // Probe token service
        try {
          await user.getIdToken();
          if (!isMounted || auth.currentUser?.uid !== user.uid) return;
          setTokenServiceDisabled(false);
        } catch (tokenErr: any) {
          if (!isMounted || auth.currentUser?.uid !== user.uid) return;
          const msg = tokenErr?.message || String(tokenErr);
          if (msg.includes('token-service-api-has-not-been-used') || msg.includes('securetoken.googleapis.com')) {
            setTokenServiceDisabled(true);
          }
        }

        await syncSocialUserProfile(user);
        if (!isMounted || auth.currentUser?.uid !== user.uid) return;

        // Listen for real-time updates on the separate socialApp profile
        try {
          const userRef = getSocialUserDocRef(user.uid);
          unsubscribeProfile = onSnapshot(
            userRef,
            (snap) => {
              if (!isMounted || auth.currentUser?.uid !== user.uid) return;
              if (snap.exists()) {
                const data = snap.data() as UserProfile;
                const isUserAdmin =
                  user.uid === MAIN_ADMIN_UID ||
                  user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase() ||
                  data.role === 'admin';
                setUserProfile(data);
                setIsAdmin(isUserAdmin);
              }
            },
            (err) => {
              console.warn('SocialApp user profile listener notice:', err?.message || err);
            }
          );
        } catch (e) {
          console.warn('Error attaching profile listener:', e);
        }

        // Auto-sync FCM token if permission was previously granted
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          requestFCMToken(user.uid).catch(() => {});
        }

        if (isMounted && auth.currentUser?.uid === user.uid) {
          setLoading(false);
        }
      } else {
        setUserProfile(null);
        setIsAdmin(false);
        setLoading(false);
      }
    });

    return () => {
      isMounted = false;
      unsubscribeAuth();
      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }
    };
  }, []);

  const requestPushPermissions = async (): Promise<string | null> => {
    if (!currentUser?.uid) return null;
    return await requestFCMToken(currentUser.uid);
  };

  const signUpWithEmail = async (email: string, pass: string, name: string, username: string) => {
    setAuthNotice(null);
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    await updateProfile(cred.user, {
      displayName: name,
      photoURL: `https://api.dicebear.com/7.x/avataaars/svg?seed=${cred.user.uid}`,
    });
    await syncSocialUserProfile(cred.user, name, username);
  };

  const logInWithEmail = async (email: string, pass: string) => {
    setAuthNotice(null);
    await signInWithEmailAndPassword(auth, email, pass);
  };

  // Google Sign-In: works for all previously registered accounts and new registrations
  const logInWithGoogle = async () => {
    setAuthNotice(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(auth, provider);
    await syncSocialUserProfile(result.user);
  };

  const logOut = async () => {
    if (isLoggingOutRef.current) return;
    isLoggingOutRef.current = true;
    setIsLoggingOut(true);
    setAuthNotice(null);

    try {
      const activeUid = auth.currentUser?.uid || currentUser?.uid;
      if (activeUid) {
        // Bounded cleanup so slow/offline RTDB or FCM never blocks Firebase signOut(auth)
        await Promise.race([
          Promise.all([
            setExplicitOffline(activeUid).catch(() => {}),
            removeFCMToken(activeUid).catch(() => {}),
          ]),
          new Promise<void>((resolve) => setTimeout(resolve, 800)),
        ]);
      }

      await signOut(auth);

      if (auth.currentUser !== null) {
        throw new Error('Firebase authentication session did not clear after signOut.');
      }

      setCurrentUser(null);
      setUserProfile(null);
      setIsAdmin(false);
      setAuthNotice({
        type: 'success',
        message: 'Logged out successfully',
      });
    } catch (error: any) {
      console.error('Firebase signOut error:', error);
      setAuthNotice({
        type: 'error',
        message: error?.message ? `Log out failed: ${error.message}` : 'Log out failed. Please try again.',
      });
      throw error;
    } finally {
      isLoggingOutRef.current = false;
      setIsLoggingOut(false);
    }
  };

  const resetPassword = async (email: string) => {
    await sendPasswordResetEmail(auth, email);
  };

  const updateUserProfile = async (data: Partial<UserProfile>) => {
    if (!currentUser || !userProfile) return;
    // Strip privileged fields so self-service updates can never alter verified or admin state
    const {
      isVerified: _ignoreVerified,
      verifiedAt: _ignoreVerifiedAt,
      verifiedBy: _ignoreVerifiedBy,
      role: _ignoreRole,
      isSuspended: _ignoreSuspended,
      ...safeProfileData
    } = data;

    try {
      await updateSocialUserProfile(currentUser.uid, safeProfileData);

      // Also sync to Realtime Database users/${uid} as required for Privacy & Media
      try {
        const rtdbPayload: Record<string, any> = {};
        if (data.adminBadgeVisibility !== undefined) {
          rtdbPayload.adminBadgeVisibility = data.adminBadgeVisibility;
        }
        if (data.photoURL !== undefined) {
          rtdbPayload.photoURL = data.photoURL;
        }
        if (data.coverURL !== undefined) {
          rtdbPayload.coverURL = data.coverURL;
        }
        if (Object.keys(rtdbPayload).length > 0) {
          await rtdbUpdate(rtdbRef(rtdb, `users/${currentUser.uid}`), rtdbPayload);
        }
      } catch (rtdbErr) {
        console.warn('RTDB updateUserProfile sync notice:', rtdbErr);
      }

      setUserProfile((prev) => (prev ? { ...prev, ...safeProfileData } : null));
    } catch (error) {
      console.warn('updateUserProfile error:', error);
      setUserProfile((prev) => (prev ? { ...prev, ...safeProfileData } : null));
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        userProfile,
        isAdmin,
        isMainAdmin: ((auth.currentUser?.uid || currentUser?.uid) ?? '').trim() === MAIN_ADMIN_UID,
        loading,
        isLoggingOut,
        authNotice,
        clearAuthNotice,
        tokenServiceDisabled,
        signUpWithEmail,
        logInWithEmail,
        logInWithGoogle,
        logOut,
        resetPassword,
        updateUserProfile,
        requestPushPermissions,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
