import { Component, inject, OnInit } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Header } from './layout/header/header';
import { Footer } from './pages/footer/footer';
import { StoreConfigService } from './store-config.service';
@Component({
  imports: [RouterOutlet, Header, Footer],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  private readonly storeConfig = inject(StoreConfigService);
  ngOnInit() { void this.storeConfig.load(); }
}
