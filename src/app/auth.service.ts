import { Injectable, computed, inject, signal } from '@angular/core';
import { User } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { Router } from '@angular/router';
import { AuthResult, profileResult, signupResult } from './auth-flow.mjs';
type Role = 'admin' | 'customer';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private supabase = inject(SupabaseService).client;
private router = inject(Router);
  readonly user = signal<User | null>(null);
  readonly role = signal<Role | null>(null);
  readonly profileError = signal('');
  readonly roleLoading = signal(false);
  readonly isLoggedIn = computed(() => this.user() !== null);
  readonly isAdmin = computed(() => this.role() === 'admin');

  // الـ guards بتستنى الـ promise ده، عشان الـ refresh ميطردكش قبل ما الـ session تتقرا
  readonly ready: Promise<void>;

  constructor() {
    this.ready = this.init();
    this.supabase.auth.onAuthStateChange((event, session) => {
      // setTimeout عشان متنادش Supabase تاني من جوه الـ callback مباشرةً
      setTimeout(() => {
        void this.applyUser(session?.user ?? null);
        if (event === 'PASSWORD_RECOVERY') {
          void this.router.navigate(['/reset-password']);
        }
      }, 0);
    });
  }

  private async init() {
    try {
      const { data, error } = await this.supabase.auth.getSession();
      if (error) throw error;
      await this.applyUser(data.session?.user ?? null);
    } catch (error) {
      this.user.set(null);
      this.role.set(null);
      this.profileError.set(error instanceof Error ? error.message : 'Could not restore your session. Please sign in again.');
    }
  }

  private async applyUser(user: User | null) {
    if (user && this.user()?.id === user.id && !this.roleLoading() && (this.role() || this.profileError())) return;
    this.user.set(user);
    this.profileError.set('');
    if (!user) {
      this.role.set(null);
      this.roleLoading.set(false);
      return;
    }
    this.role.set(null);
    this.roleLoading.set(true);
    try {
      const result = await this.supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
      const profile = profileResult(result);
      this.role.set(profile.role);
      this.profileError.set(profile.error ?? '');
    } catch (error) {
      this.role.set(null);
      this.profileError.set(error instanceof Error ? error.message : 'Could not load your account profile.');
    } finally {
      this.roleLoading.set(false);
    }
  }

  /** بترجّع رسالة الخطأ لو فشل، أو null لو نجح */
  async signUp(name: string, email: string, password: string): Promise<AuthResult> {
    try {
      const { data, error } = await this.supabase.auth.signUp({
      email,
      password,
      options: { data: { name } },
    });
      const result = signupResult(data, error);
      if (result.kind === 'authenticated' && data?.user) {
        await this.applyUser(data.user);
        if (this.profileError()) {
          await this.supabase.auth.signOut();
          return { kind: 'error', message: this.profileError() };
        }
      }
      return result;
    } catch (error) {
      return { kind: 'error', message: error instanceof Error ? error.message : 'Could not create your account.' };
    }
  }

  async signIn(email: string, password: string): Promise<AuthResult> {
    try {
      const { data, error } = await this.supabase.auth.signInWithPassword({ email, password });
      if (error) return { kind: 'error', message: error.message };
      if (!data.user || !data.session) return { kind: 'error', message: 'Sign-in did not return an authenticated session.' };
      await this.applyUser(data.user);
      if (this.profileError()) {
        const message = this.profileError();
        await this.supabase.auth.signOut();
        return { kind: 'error', message };
      }
      return { kind: 'authenticated' };
    } catch (error) {
      return { kind: 'error', message: error instanceof Error ? error.message : 'Could not sign in.' };
    }
  }

  async requestPasswordReset(email: string): Promise<string | null> {
    try {
      const redirectTo = typeof window !== 'undefined' ? `${window.location.origin}/reset-password` : undefined;
      const { error } = await this.supabase.auth.resetPasswordForEmail(email, redirectTo ? { redirectTo } : undefined);
      return error ? error.message : null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Could not send password reset email.';
    }
  }

  async updatePassword(newPassword: string): Promise<string | null> {
    try {
      const { error } = await this.supabase.auth.updateUser({ password: newPassword });
      return error ? error.message : null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Could not update password.';
    }
  }

async signOut() {
  await this.supabase.auth.signOut();
  this.router.navigate(['/']);
}
}
