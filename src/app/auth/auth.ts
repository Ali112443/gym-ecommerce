import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../auth.service';

@Component({
  imports: [ReactiveFormsModule, RouterLink],
  selector: 'app-auth',
  styleUrl: './auth.css',
  templateUrl: './auth.html',
})
export class Auth {
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  readonly auth = inject(AuthService);

  readonly register = signal(this.route.snapshot.data['register'] === true);
  readonly error = signal('');
  readonly loading = signal(false);

  readonly form = this.fb.nonNullable.group({
    name: [''],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(6)]],
  });

  constructor() {
    // الاسم مطلوب في وضع التسجيل بس
    if (this.register()) {
      this.form.controls.name.addValidators(Validators.required);
      this.form.controls.name.updateValueAndValidity();
    }
  }

  toggle() {
    this.router.navigate([this.register() ? '/sign-in' : '/sign-up']);
  }

  async submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.error.set('Please fill in all required fields correctly.');
      return;
    }

    const { name, email, password } = this.form.getRawValue();
    this.loading.set(true);
    this.error.set('');

    const message = this.register()
      ? await this.auth.signUp(name, email, password)
      : await this.auth.signIn(email, password);

    this.loading.set(false);

  if (message) {
  this.error.set(
    message.toLowerCase().includes('rate limit')
      ? 'Too many attempts. Please wait a while and try again.'
      : message,
  );
  return;
}
    this.router.navigate(['/']);
  }
}