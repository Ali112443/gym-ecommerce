import { Injectable, computed, inject, signal } from '@angular/core';
import { User } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';
import { Router } from '@angular/router';
type Role = 'admin' | 'customer';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private supabase = inject(SupabaseService).client;
private router = inject(Router);
  readonly user = signal<User | null>(null);
  readonly role = signal<Role | null>(null);
  readonly isLoggedIn = computed(() => this.user() !== null);
  readonly isAdmin = computed(() => this.role() === 'admin');

  // الـ guards بتستنى الـ promise ده، عشان الـ refresh ميطردكش قبل ما الـ session تتقرا
  readonly ready: Promise<void>;

  constructor() {
    this.ready = this.init();
    this.supabase.auth.onAuthStateChange((_event, session) => {
      // setTimeout عشان متنادش Supabase تاني من جوه الـ callback مباشرةً
      setTimeout(() => this.applyUser(session?.user ?? null), 0);
    });
  }

  private async init() {
    const { data } = await this.supabase.auth.getSession();
    await this.applyUser(data.session?.user ?? null);
  }

  private async applyUser(user: User | null) {
    this.user.set(user);
    if (!user) {
      this.role.set(null);
      return;
    }
    const { data } = await this.supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();
    this.role.set((data?.role as Role) ?? 'customer');
  }

  /** بترجّع رسالة الخطأ لو فشل، أو null لو نجح */
  async signUp(name: string, email: string, password: string): Promise<string | null> {
    const { error } = await this.supabase.auth.signUp({
      email,
      password,
      options: { data: { name } },
    });
    return error?.message ?? null;
  }

  async signIn(email: string, password: string): Promise<string | null> {
    const { error } = await this.supabase.auth.signInWithPassword({ email, password });
    return error?.message ?? null;
  }

async signOut() {
  await this.supabase.auth.signOut();
  this.router.navigate(['/']);
}
}