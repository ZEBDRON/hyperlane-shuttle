import { MobileNavigation } from './mobile-navigation';
import { Component } from '@angular/core';
import { ToastHost } from '@hyperlane-shuttle/shuttle-auth';
import { RouterModule } from '@angular/router';

@Component({
  imports: [RouterModule, ToastHost, MobileNavigation],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected title = 'booking';
}
