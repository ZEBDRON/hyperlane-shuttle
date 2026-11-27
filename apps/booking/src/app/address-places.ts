import { environment } from '../environments/environment';

interface AddressComponent {
  types: string[];
  longText: string;
  shortText: string;
}

export interface AddressPrediction {
  placeId: string;
  text: { toString(): string };
  toPlace(): {
    addressComponents?: AddressComponent[];
    fetchFields(options: { fields: string[] }): Promise<unknown>;
  };
}

interface PlacesLibrary {
  AutocompleteSessionToken: new () => object;
  AutocompleteSuggestion: {
    fetchAutocompleteSuggestions(options: {
      input: string;
      includedRegionCodes: string[];
      sessionToken: object;
    }): Promise<{ suggestions: { placePrediction?: AddressPrediction }[] }>;
  };
}

type MapsWindow = Window & {
  google?: { maps?: { importLibrary(name: string): Promise<PlacesLibrary> } };
  hyperlaneAddressPlacesReady?: () => void;
  gm_authFailure?: () => void;
};

export const placesConfigured = !!environment.googleMapsApiKey.trim();
let library: Promise<PlacesLibrary> | undefined;

export function loadAddressPlaces(): Promise<PlacesLibrary> {
  if (library) return library;
  const browser = window as MapsWindow;
  if (browser.google?.maps?.importLibrary) return browser.google.maps.importLibrary('places');

  library = new Promise<PlacesLibrary>((resolve, reject) => {
    const script = document.createElement('script');
    const previousAuthFailure = browser.gm_authFailure;
    const cleanup = () => {
      clearTimeout(timeout);
      delete browser.hyperlaneAddressPlacesReady;
      browser.gm_authFailure = previousAuthFailure;
    };
    const failed = () => {
      cleanup();
      script.remove();
      reject(new Error('Google Maps could not load'));
    };
    const timeout = setTimeout(failed, 10000);
    browser.gm_authFailure = failed;
    browser.hyperlaneAddressPlacesReady = () => {
      const maps = browser.google?.maps;
      if (!maps) { failed(); return; }
      maps.importLibrary('places').then(places => {
        cleanup();
        resolve(places);
      }, failed);
    };
    const url = new URL('https://maps.googleapis.com/maps/api/js');
    url.search = new URLSearchParams({
      key: environment.googleMapsApiKey.trim(), callback: 'hyperlaneAddressPlacesReady',
      loading: 'async', v: 'quarterly', language: 'en', region: 'CA',
    }).toString();
    script.async = true;
    script.src = url.toString();
    script.onerror = failed;
    document.head.append(script);
  }).catch(error => {
    library = undefined;
    throw error;
  });
  return library;
}

export async function readStreetAddress(prediction: AddressPrediction, city: string) {
  const place = prediction.toPlace();
  await place.fetchFields({ fields: ['addressComponents'] });
  const components = place.addressComponents ?? [];
  const component = (type: string) => components.find(part => part.types.includes(type));
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
  const cityMatches = components.some(part =>
    part.types.some(type => type === 'locality' || type === 'postal_town' || type === 'administrative_area_level_3') &&
    normalize(part.longText) === normalize(city));
  if (!cityMatches || component('administrative_area_level_1')?.shortText !== 'BC' ||
      component('country')?.shortText !== 'CA') {
    throw new Error('wrong-city');
  }

  const number = component('street_number')?.longText;
  const street = component('route')?.longText;
  if (!number || !street) throw new Error('missing-street');
  const unit = component('subpremise')?.longText;
  return {
    addressLine1: (unit ? unit + '-' : '') + number + ' ' + street,
    postalCode: component('postal_code')?.longText ?? '',
  };
}
