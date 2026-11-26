import { Notification, phoneAddress } from './delivery';

type Contact = { email?: string | null; phone?: string | null };
export function bookingRecipients(booker: Contact, passengers: Contact[], channels: readonly ('email' | 'sms' | 'whatsapp')[]) {
  const recipients = new Map<string, Pick<Notification, 'channel' | 'recipient'>>();
  for (const contact of [booker, ...passengers]) {
    for (const channel of channels) {
      const recipient = channel === 'email' ? contact.email?.trim().toLowerCase() : phoneAddress(contact.phone ?? '');
      if (recipient) recipients.set(channel + ':' + recipient, { channel, recipient });
    }
  }
  return recipients;
}
