import { Injectable } from '@angular/core';
import { environment } from '../environments/environment';
import type { LocationType } from './admin-api';

interface GooglePlace {
    displayName?: string;
    location?: { lat(): number; lng(): number };
    fetchFields(options: { fields: string[] }): Promise<unknown>;
}

export interface PlacePrediction {
    placeId: string;
    mainText?: { text: string };
    secondaryText?: { text: string };
    toPlace(): GooglePlace;
}
interface PlacesLibrary {
    Place: new (options: { id: string }) => GooglePlace;
    AutocompleteSessionToken: new () => object;
    AutocompleteSuggestion: {
        fetchAutocompleteSuggestions(request: { input: string; sessionToken: object; includedPrimaryTypes?: string[]; language: string; region: string }): Promise<{ suggestions: { placePrediction?: PlacePrediction }[] }>;
    };
}
type MapsWindow = Window & {
    google?: { maps?: { importLibrary(name: string): Promise<PlacesLibrary> } };
    hyperlaneMapsReady?: () => void;
    gm_authFailure?: () => void;
};
let libraryPromise: Promise<PlacesLibrary> | undefined;
let authenticationFailed = false;

export class PlaceSearchError extends Error {
    constructor(readonly code: 'MISSING_KEY' | 'SCRIPT_LOAD_FAILED' | 'SDK_MISSING' | 'AUTH_FAILED') { super(code); }
}

// Report actionable causes without exposing request URLs, credentials or raw SDK errors.
export function placeSearchMessage(error: unknown): string {
    const value = error as { code?: unknown; message?: unknown } | null;
    const code = typeof value?.code === 'string' ? value.code.toUpperCase() : '';
    const message = typeof value?.message === 'string' ? value.message.toUpperCase() : '';
    if (code === 'MISSING_KEY') return 'Google Maps search is not configured in this version of the app. Enter the name manually or ask your administrator to configure it.';
    if (['SCRIPT_LOAD_FAILED', 'SDK_MISSING'].includes(code)) return 'Google Maps could not load. Check your connection or browser blockers, then try again. You can enter the name manually.';
    if (code === 'AUTH_FAILED' || /REQUEST_DENIED|PERMISSION_DENIED|API.?KEY|NOT.?AUTHORIZED|NOT.?ACTIVATED|BILLING|REFERER|INVALID.?KEY|AUTHENTICATION|AUTHORIZATION|FORBIDDEN/.test(code + ' ' + message)) return 'Google Maps denied this request. Check the API key, allowed websites, Maps JavaScript API, Places API (New), and billing in Google Cloud. You can enter the name manually.';
    if (/OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED|QUOTA/.test(code + ' ' + message)) return 'Google Maps search quota has been reached. Try again later or enter the name manually.';
    if (/INVALID_REQUEST|INVALID_ARGUMENT/.test(code + ' ' + message)) return 'Google Maps rejected the search options. Try another search or enter the name manually.';
    return 'Google Maps search failed. Check the browser console for the Google error, then try again. You can enter the name manually.';
}

@Injectable({ providedIn: 'root' })
export class GooglePlaces {
    private readonly key = environment.googleMapsApiKey.trim();
    readonly configured = !!this.key;
    private load(): Promise<PlacesLibrary> {
        if (!this.configured) return Promise.reject(new PlaceSearchError('MISSING_KEY'));
        if (authenticationFailed) return Promise.reject(new PlaceSearchError('AUTH_FAILED'));
        if (libraryPromise) return libraryPromise;
        const browser = window as MapsWindow;
        if (browser.google?.maps?.importLibrary) return browser.google.maps.importLibrary('places');
        libraryPromise = new Promise<PlacesLibrary>((resolve, reject) => {
            const script = document.createElement('script');
            script.id = 'hyperlane-google-maps';
            script.async = true;
            const finish = () => { clearTimeout(timeout); delete browser.hyperlaneMapsReady; };
            const fail = () => { finish(); restoreAuthFailure(); script.remove(); reject(new PlaceSearchError('SCRIPT_LOAD_FAILED')); };
            const previousAuthFailure = browser.gm_authFailure;
            const onAuthFailure = () => {
                authenticationFailed = true;
                finish(); script.remove(); reject(new PlaceSearchError('AUTH_FAILED'));
                restoreAuthFailure();
                previousAuthFailure?.();
            };
            const restoreAuthFailure = () => { if (browser.gm_authFailure === onAuthFailure) browser.gm_authFailure = previousAuthFailure; };
            browser.gm_authFailure = onAuthFailure;
            const timeout = setTimeout(fail, 15000);
            browser.hyperlaneMapsReady = () => {
                finish();
                const maps = browser.google?.maps;
                if (!maps) { restoreAuthFailure(); script.remove(); reject(new PlaceSearchError('SDK_MISSING')); return; }
                maps.importLibrary('places').then(resolve, error => { restoreAuthFailure(); reject(error); });
            };
            script.onerror = fail;
            const url = new URL('https://maps.googleapis.com/maps/api/js');
            url.search = new URLSearchParams({ key: this.key, loading: 'async', callback: 'hyperlaneMapsReady', v: 'quarterly', language: 'en', region: 'CA' }).toString();
            script.src = url.toString();
            document.head.appendChild(script);
        }).catch(error => { libraryPromise = undefined; throw error; });
        return libraryPromise;
    }
    async session() { const places = await this.load(); return new places.AutocompleteSessionToken(); }
    async search(input: string, type: LocationType | 'point', sessionToken: object): Promise<PlacePrediction[]> {
        const places = await this.load();
        const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input, sessionToken, ...(type === 'point' ? {} : { includedPrimaryTypes: type === 'airport' ? ['airport'] : ['(cities)'] }),
            language: 'en', region: 'ca',
        });
        return suggestions.flatMap(suggestion => suggestion.placePrediction ? [suggestion.placePrediction] : []);
    }
    async selection(prediction: PlacePrediction): Promise<{ name: string; placeId: string; latitude: number; longitude: number }> {
        const place = prediction.toPlace();
        await place.fetchFields({ fields: ['displayName', 'location'] });
        if (!prediction.placeId) throw new Error('Google did not return a place reference.');
        return {
            name: (prediction.mainText?.text || place.displayName || '').trim(),
            placeId: prediction.placeId,
            ...this.readCoordinates(place),
        };
    }
    async coordinates(placeId: string) {
        const { Place } = await this.load();
        const place = new Place({ id: placeId });
        await place.fetchFields({ fields: ['location'] });
        return this.readCoordinates(place);
    }
    private readCoordinates(place: GooglePlace) {
        const latitude = place.location?.lat();
        const longitude = place.location?.lng();
        if (typeof latitude !== 'number' || typeof longitude !== 'number' || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            throw new Error('Google did not return a precise map location.');
        }
        return { latitude, longitude };
    }
}
