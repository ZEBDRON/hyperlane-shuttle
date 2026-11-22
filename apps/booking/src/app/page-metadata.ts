import { Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

export const bookingTitle = 'Terrace Airport Shuttle | Kitimat & Prince Rupert | Hyperlane';
export const bookingDescription = 'Book Hyperlane shuttles between Terrace airport (YXT) and Kitimat or Prince Rupert in Northwest BC. Choose your departure and pickup point online.';

@Injectable()
export class BookingPageMetadata extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);

  override updateTitle(snapshot: RouterStateSnapshot): void {
    this.title.setTitle(this.buildTitle(snapshot) ?? bookingTitle);
    let route = snapshot.root;
    let description = bookingDescription;
    while (route) {
      if (typeof route.data['description'] === 'string') description = route.data['description'];
      if (!route.firstChild) break;
      route = route.firstChild;
    }
    this.meta.updateTag({ name: 'description', content: description });
  }
}
