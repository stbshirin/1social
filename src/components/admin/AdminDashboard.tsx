import React, { useState, useEffect } from 'react';
import {
  Shield,
  Users,
  FileText,
  AlertTriangle,
  CheckCircle,
  Ban,
  Trash2,
  PhoneCall,
  Search,
  BadgeCheck,
  XCircle,
  X,
  Lock,
} from 'lucide-react';
import {
  collection,
  query,
  onSnapshot,
  doc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { db, auth } from '../../firebase/config';
import { useAuth, MAIN_ADMIN_UID } from '../../context/AuthContext';
import { UserProfile, Post, ReportItem, CallSession } from '../../types';
import {
  getSocialUsersCollection,
  updateSocialUserProfile,
  setUserVerifiedStatus,
} from '../../services/userService';
import { formatFirestoreErrorMessage } from '../../utils/firestoreError';
import { VerifiedBadge } from '../common/VerifiedBadge';

function formatVerifiedDate(verifiedAt: unknown): string | null {
  if (!verifiedAt) return null;
  try {
    const date =
      typeof verifiedAt === 'object' &&
      verifiedAt !== null &&
      'toDate' in verifiedAt &&
      typeof (verifiedAt as { toDate: () => Date }).toDate === 'function'
        ? (verifiedAt as { toDate: () => Date }).toDate()
        : new Date(verifiedAt as string | number);
    if (isNaN(date.getTime())) return null;
    return date.toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return null;
  }
}

export const AdminDashboard: React.FC = () => {
  const { isAdmin, currentUser } = useAuth();
  const firebaseAuthUid = (auth.currentUser?.uid || currentUser?.uid || '').trim();
  const isMainAdmin = firebaseAuthUid === MAIN_ADMIN_UID;
  const [activeTab, setActiveTab] = useState<'users' | 'posts' | 'reports' | 'calls'>('users');

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [calls, setCalls] = useState<CallSession[]>([]);

  const [userSearch, setUserSearch] = useState('');
  const [postSearch, setPostSearch] = useState('');

  // Verified Badge Confirmation Modal & Feedback State (Main Admin Only)
  const [verifyConfirmTarget, setVerifyConfirmTarget] = useState<{
    user: UserProfile;
    nextVerified: boolean;
  } | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Real-time listener for socialApp users
  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(
      getSocialUsersCollection(),
      (snap) => {
        setUsers(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              ...data,
              id: d.id,
              uid: ((data.uid as string) || d.id).trim(),
            } as UserProfile;
          })
        );
      },
      (error) => {
        console.warn('Admin users listener notice:', error?.message || error);
      }
    );
    return () => unsub();
  }, [isAdmin]);

  // Real-time listener for posts
  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(
      collection(db, 'posts'),
      (snap) => {
        setPosts(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Post)));
      },
      (error) => {
        console.warn('Admin posts listener notice:', error?.message || error);
      }
    );
    return () => unsub();
  }, [isAdmin]);

  // Real-time listener for reports
  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(
      collection(db, 'reports'),
      (snap) => {
        setReports(snap.docs.map((d) => ({ id: d.id, ...d.data() } as ReportItem)));
      },
      (error) => {
        console.warn('Admin reports listener notice:', error?.message || error);
      }
    );
    return () => unsub();
  }, [isAdmin]);

  // Real-time listener for calls
  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(
      collection(db, 'calls'),
      (snap) => {
        setCalls(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CallSession)));
      },
      (error) => {
        console.warn('Admin calls listener notice:', error?.message || error);
      }
    );
    return () => unsub();
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="w-full max-w-md mx-auto my-16 p-8 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm">
        <Shield size={44} className="mx-auto text-rose-500 mb-3" />
        <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">Access Restricted</h3>
        <p className="text-xs text-slate-400">
          This administrative moderation panel is strictly reserved for authorized administrators.
        </p>
      </div>
    );
  }

  // Admin Actions
  const toggleSuspendUser = async (u: UserProfile) => {
    try {
      await updateSocialUserProfile(u.uid, {
        isSuspended: !u.isSuspended,
      });
    } catch (e) {
      console.warn('Error updating suspension:', e);
    }
  };

  const handleToggleBadgeClick = (targetUser: UserProfile) => {
    const activeUid = (auth.currentUser?.uid || currentUser?.uid || '').trim();
    if (!isMainAdmin || activeUid !== MAIN_ADMIN_UID) {
      setVerifyFeedback({
        type: 'error',
        message: 'Unauthorized: Only the Main Admin can toggle Verified Badges.',
      });
      return;
    }

    const nextVerified = !(targetUser.isVerified === true);
    setVerifyFeedback(null);
    setVerifyConfirmTarget({ user: targetUser, nextVerified });
  };

  const handleConfirmVerifyAction = async () => {
    const activeUid = (auth.currentUser?.uid || currentUser?.uid || '').trim();
    if (!verifyConfirmTarget || !isMainAdmin || activeUid !== MAIN_ADMIN_UID) return;
    const { user: targetUser, nextVerified } = verifyConfirmTarget;
    const targetUid = (targetUser.id || targetUser.uid || '').trim();
    if (!targetUid) return;

    setVerifyLoading(true);
    setVerifyFeedback(null);
    try {
      await setUserVerifiedStatus(targetUid, nextVerified, activeUid);
      const nowIso = new Date().toISOString();
      setUsers((prev) =>
        prev.map((u) =>
          (u.id || u.uid) === targetUid
            ? {
                ...u,
                isVerified: nextVerified,
                verifiedAt: nextVerified ? nowIso : null,
                verifiedBy: nextVerified ? activeUid : null,
                updatedAt: nowIso,
              }
            : u
        )
      );
      setVerifyFeedback({
        type: 'success',
        message: nextVerified
          ? `Blue Verified Badge granted to ${targetUser.displayName} (@${targetUser.username}).`
          : `Blue Verified Badge removed from ${targetUser.displayName} (@${targetUser.username}).`,
      });
      setVerifyConfirmTarget(null);
    } catch (err: unknown) {
      setVerifyFeedback({
        type: 'error',
        message: formatFirestoreErrorMessage(err, 'Failed to update verified badge status.'),
      });
    } finally {
      setVerifyLoading(false);
    }
  };

  const deletePostAsAdmin = async (postId: string) => {
    if (!window.confirm('Delete this post immediately across the platform?')) return;
    try {
      await deleteDoc(doc(db, 'posts', postId));
    } catch (e) {
      console.warn('Error deleting post as admin:', e);
    }
  };

  const handleResolveReport = async (reportId: string, status: 'resolved' | 'dismissed') => {
    try {
      await updateDoc(doc(db, 'reports', reportId), {
        status,
        resolvedAt: new Date().toISOString(),
      });
    } catch (e) {
      console.warn('Error resolving report:', e);
    }
  };

  const pendingReports = reports.filter((r) => r.status === 'pending');

  return (
    <div className="w-full max-w-5xl mx-auto py-6 px-3 sm:px-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border border-indigo-900/50 rounded-3xl p-6 text-white mb-8 shadow-xl">
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2.5 rounded-2xl bg-indigo-600/30 border border-indigo-500/30 text-indigo-400">
            <Shield size={24} />
          </div>
          <div>
            <h1 className="text-xl font-bold">1 social Admin & Moderation Center</h1>
            <p className="text-xs text-indigo-200/70">
              Logged in as verified administrator ({currentUser?.email})
            </p>
          </div>
        </div>

        {/* Quick Stats Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-6">
          <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
            <div className="flex items-center gap-2 text-indigo-300 text-xs font-medium mb-1">
              <Users size={16} />
              <span>Registered Users</span>
            </div>
            <p className="text-2xl font-black">{users.length}</p>
          </div>

          <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
            <div className="flex items-center gap-2 text-indigo-300 text-xs font-medium mb-1">
              <FileText size={16} />
              <span>Total Posts</span>
            </div>
            <p className="text-2xl font-black">{posts.length}</p>
          </div>

          <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
            <div className="flex items-center gap-2 text-amber-300 text-xs font-medium mb-1">
              <AlertTriangle size={16} />
              <span>Pending Reports</span>
            </div>
            <p className="text-2xl font-black text-amber-400">{pendingReports.length}</p>
          </div>

          <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
            <div className="flex items-center gap-2 text-emerald-300 text-xs font-medium mb-1">
              <PhoneCall size={16} />
              <span>Logged Calls</span>
            </div>
            <p className="text-2xl font-black text-emerald-400">{calls.length}</p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex bg-slate-100 dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200 dark:border-slate-800 mb-6">
        <button
          onClick={() => setActiveTab('users')}
          className={`flex-1 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-all cursor-pointer ${
            activeTab === 'users'
              ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Users ({users.length})
        </button>
        <button
          onClick={() => setActiveTab('posts')}
          className={`flex-1 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-all cursor-pointer ${
            activeTab === 'posts'
              ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Posts ({posts.length})
        </button>
        <button
          onClick={() => setActiveTab('reports')}
          className={`flex-1 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-all cursor-pointer relative ${
            activeTab === 'reports'
              ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Reports
          {pendingReports.length > 0 && (
            <span className="ml-1.5 px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold">
              {pendingReports.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('calls')}
          className={`flex-1 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-all cursor-pointer ${
            activeTab === 'calls'
              ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm'
              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          WebRTC Sessions ({calls.length})
        </button>
      </div>

      {/* Users Tab Table */}
      {activeTab === 'users' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Registered Users & Verification Control
              </h3>
              <p className="text-[11px] text-slate-400">
                {isMainAdmin
                  ? `Main Admin UID verified (${firebaseAuthUid}): You can grant or remove Blue Verified Badges for any account.`
                  : `Verified Badge control locked. Required Main Admin UID: ${MAIN_ADMIN_UID} • Current Firebase Auth UID: ${firebaseAuthUid || 'Unknown'}`}
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search name, @username, email or UID..."
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none"
              />
            </div>
          </div>

          {!isMainAdmin && (
            <div className="mx-4 mt-3 px-4 py-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2">
                <Lock size={15} className="shrink-0 mt-0.5 text-amber-400" />
                <div>
                  <p className="font-bold text-amber-200">
                    Read-only Verification Controls (Authenticated UID does not match Main Admin UID)
                  </p>
                  <p className="text-[11px] text-amber-200/80 mt-0.5">
                    Your current Firebase Auth UID in this project is{' '}
                    <code className="px-1.5 py-0.5 rounded bg-black/30 font-mono select-all">
                      {firebaseAuthUid || 'none'}
                    </code>
                    , whereas Main Admin authority is strictly bound to UID{' '}
                    <code className="px-1.5 py-0.5 rounded bg-black/30 font-mono select-all">
                      {MAIN_ADMIN_UID}
                    </code>
                    .
                  </p>
                </div>
              </div>
            </div>
          )}

          {verifyFeedback && (
            <div
              className={`mx-4 mt-3 px-4 py-2.5 rounded-2xl text-xs font-semibold flex items-center justify-between ${
                verifyFeedback.type === 'success'
                  ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20'
                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
              }`}
            >
              <span>{verifyFeedback.message}</span>
              <button
                type="button"
                onClick={() => setVerifyFeedback(null)}
                className="ml-3 opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-400 uppercase border-b border-slate-200 dark:border-slate-800 font-semibold">
                <tr>
                  <th className="px-3.5 py-3">User</th>
                  <th className="px-3.5 py-3">Firebase UID</th>
                  <th className="px-3.5 py-3">Role & Status</th>
                  <th className="px-3.5 py-3">Verified Status</th>
                  <th className="px-3.5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {users
                  .filter((u) => {
                    const q = userSearch.toLowerCase().trim();
                    if (!q) return true;
                    return (
                      u.displayName?.toLowerCase().includes(q) ||
                      u.username?.toLowerCase().includes(q) ||
                      u.email?.toLowerCase().includes(q) ||
                      u.uid?.toLowerCase().includes(q)
                    );
                  })
                  .map((u) => {
                    const isVerifiedUser = u.isVerified === true;
                    const verifiedDateLabel = isVerifiedUser
                      ? formatVerifiedDate(u.verifiedAt)
                      : null;
                    const rowKey = (u.id || u.uid).trim();
                    return (
                      <tr key={rowKey} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                        <td className="px-3.5 py-3">
                          <div className="flex items-center gap-2.5">
                            <img
                              src={u.photoURL || `https://api.dicebear.com/7.x/avataaars/svg?seed=${u.uid}`}
                              alt={u.displayName}
                              className="w-9 h-9 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                            />
                            <div className="min-w-0 max-w-[170px]">
                              <div className="flex items-center gap-1.5">
                                <p className="font-bold text-slate-900 dark:text-white truncate">
                                  {u.displayName}
                                </p>
                                <VerifiedBadge user={u} size="xs" />
                              </div>
                              <p className="text-[10px] text-slate-400 truncate">
                                @{u.username} {u.email ? `• ${u.email}` : ''}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <code
                            title={u.uid}
                            className="inline-block max-w-[130px] truncate text-[10px] font-mono px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 select-all align-middle"
                          >
                            {u.uid}
                          </code>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                u.role === 'admin'
                                  ? 'bg-amber-500/10 text-amber-500'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                              }`}
                            >
                              {u.role || 'user'}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                u.isSuspended
                                  ? 'bg-rose-500/10 text-rose-500'
                                  : 'bg-emerald-500/10 text-emerald-500'
                              }`}
                            >
                              {u.isSuspended ? 'Suspended' : 'Active'}
                            </span>
                          </div>
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          {isVerifiedUser ? (
                            <div className="flex flex-col items-start gap-0.5">
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/10 text-sky-500 border border-sky-500/20">
                                <BadgeCheck size={12} />
                                <span>Verified</span>
                              </span>
                              {verifiedDateLabel && (
                                <span className="text-[9px] text-slate-400 pl-1">
                                  {verifiedDateLabel}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-400">
                              Not Verified
                            </span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                            {isMainAdmin ? (
                              <button
                                type="button"
                                disabled={verifyLoading}
                                onClick={() => handleToggleBadgeClick(u)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${
                                  isVerifiedUser
                                    ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-950/50'
                                    : 'bg-sky-600 hover:bg-sky-500 text-white shadow-xs'
                                }`}
                                title={
                                  isVerifiedUser
                                    ? 'Remove Blue Verified Badge'
                                    : 'Give Blue Verified Badge'
                                }
                              >
                                {isVerifiedUser ? (
                                  <>
                                    <XCircle size={13} />
                                    <span>Remove Verified Badge</span>
                                  </>
                                ) : (
                                  <>
                                    <BadgeCheck size={13} />
                                    <span>Give Verified Badge</span>
                                  </>
                                )}
                              </button>
                            ) : (
                              <span
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl whitespace-nowrap bg-slate-100 dark:bg-slate-800 text-slate-400 text-[10px] font-semibold"
                                title="Only Main Admin can modify Verified Badges"
                              >
                                <Lock size={11} />
                                <span>Main Admin Only</span>
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() => toggleSuspendUser(u)}
                              className={`px-2.5 py-1.5 rounded-xl font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                                u.isSuspended
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                  : 'bg-rose-50 dark:bg-rose-950/30 text-rose-600 hover:bg-rose-100'
                              }`}
                            >
                              {u.isSuspended ? 'Reactivate' : 'Suspend'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Posts Tab Moderation */}
      {activeTab === 'posts' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Platform Posts</h3>
            <div className="relative w-60">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search post text..."
                value={postSearch}
                onChange={(e) => setPostSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1 text-xs rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {posts
              .filter((p) => p.content?.toLowerCase().includes(postSearch.toLowerCase()))
              .map((p) => (
                <div key={p.id} className="p-4 flex items-start justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="font-bold text-slate-900 dark:text-white">{p.authorName}</span>
                      <VerifiedBadge user={{ uid: p.authorId }} size="xs" />
                      <span className="text-[10px] text-slate-400">@{p.authorUsername}</span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-2">{p.content}</p>
                    {p.mediaUrl && (
                      <span className="inline-block mt-1 text-[10px] text-indigo-500">
                        Attachment: {p.mediaType}
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => deletePostAsAdmin(p.id)}
                    className="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-xl transition-colors cursor-pointer"
                    title="Remove post"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Reports Tab */}
      {activeTab === 'reports' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Flagged Content Reports</h3>
          </div>

          {reports.length === 0 ? (
            <div className="p-8 text-center text-slate-400 text-xs">No reports submitted.</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {reports.map((r) => (
                <div key={r.id} className="p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-500">
                        {r.targetType.toUpperCase()}
                      </span>
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{r.reason}</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{r.details || 'No additional details provided.'}</p>
                    <p className="text-[10px] text-slate-400 mt-1">Status: <span className="font-semibold">{r.status}</span></p>
                  </div>

                  {r.status === 'pending' && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleResolveReport(r.id, 'resolved')}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer shadow-sm"
                      >
                        Action / Resolve
                      </button>
                      <button
                        onClick={() => handleResolveReport(r.id, 'dismissed')}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* WebRTC Calls Tab */}
      {activeTab === 'calls' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">WebRTC Call Signaling Log</h3>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {calls.length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-xs">No call sessions recorded yet.</div>
            ) : (
              calls.map((c) => (
                <div key={c.id} className="p-4 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {c.callerName} ➔ {c.calleeName}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      Type: {c.type} • Status: <span className="font-semibold text-indigo-400">{c.status}</span>
                    </p>
                  </div>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {c.duration ? `${c.duration}s` : 'Session ID: ' + c.id.slice(0, 6)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Confirmation Modal for Grant / Remove Blue Verified Badge (Main Admin Only) */}
      {verifyConfirmTarget && isMainAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <div
                  className={`p-2 rounded-xl ${
                    verifyConfirmTarget.nextVerified
                      ? 'bg-sky-500/10 text-sky-500'
                      : 'bg-amber-500/10 text-amber-500'
                  }`}
                >
                  <BadgeCheck size={20} />
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {verifyConfirmTarget.nextVerified
                    ? 'Give Blue Verified Badge'
                    : 'Remove Blue Verified Badge'}
                </h3>
              </div>
              <button
                type="button"
                disabled={verifyLoading}
                onClick={() => setVerifyConfirmTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center gap-3 mb-4">
              <img
                src={
                  verifyConfirmTarget.user.photoURL ||
                  `https://api.dicebear.com/7.x/avataaars/svg?seed=${verifyConfirmTarget.user.uid}`
                }
                alt={verifyConfirmTarget.user.displayName}
                className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {verifyConfirmTarget.user.displayName}
                  </p>
                  <VerifiedBadge user={verifyConfirmTarget.user} size="xs" />
                </div>
                <p className="text-xs text-slate-400 truncate">
                  @{verifyConfirmTarget.user.username}
                </p>
                <p className="text-[10px] font-mono text-slate-400 truncate">
                  UID: {verifyConfirmTarget.user.uid}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mb-5">
              {verifyConfirmTarget.nextVerified
                ? 'Are you sure you want to grant the Blue Verified Badge to this user? It will appear across their Profile, Feed Posts, Comments, Messenger, and Search results without granting Admin permissions.'
                : 'Are you sure you want to remove the Blue Verified Badge from this user? Their verified badge will immediately disappear across the entire platform.'}
            </p>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={verifyLoading}
                onClick={() => setVerifyConfirmTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={verifyLoading}
                onClick={handleConfirmVerifyAction}
                className={`px-5 py-2 rounded-xl text-xs font-semibold text-white shadow-md cursor-pointer disabled:opacity-50 ${
                  verifyConfirmTarget.nextVerified
                    ? 'bg-sky-600 hover:bg-sky-500'
                    : 'bg-rose-600 hover:bg-rose-500'
                }`}
              >
                {verifyLoading
                  ? 'Updating...'
                  : verifyConfirmTarget.nextVerified
                  ? 'Confirm & Verify User'
                  : 'Confirm Removal'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
