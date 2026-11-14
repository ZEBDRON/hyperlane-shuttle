import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AdminBookingsService } from './admin-bookings.service';
import { AdminScopeQuery } from './admin.dto';

@Injectable()
export class AdminDashboardService {
  constructor(private readonly db: DataSource, private readonly bookings: AdminBookingsService) {}

  async dashboard(query: AdminScopeQuery) {
    const serviceDate = query.date ?? new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    return this.db.transaction('REPEATABLE READ', async tx => {
      const overview = await this.bookings.overview(tx, { ...query, page: 1, pageSize: 6 }, serviceDate);
      // Scheduled trips belong to the shuttle catalog, independently of charter booking filters.
      const trips = await tx.query(`SELECT CAST(t.id AS CHAR) AS id,CAST(t.route_id AS CHAR) AS route_id,
        DATE_FORMAT(t.trip_date,'%Y-%m-%d') AS trip_date,TIME_FORMAT(t.departure_time,'%H:%i:%s') AS departure_time,
        t.status,t.seat_capacity,CAST(t.driver_id AS CHAR) AS driver_id,d.full_name AS driver_name,
        CAST(t.vehicle_id AS CHAR) AS vehicle_id,v.unit_number,v.plate_number,r.route_name
        FROM shuttle_trips t JOIN shuttle_routes r ON r.id=t.route_id
        LEFT JOIN shuttle_users d ON d.id=t.driver_id LEFT JOIN shuttle_vehicles v ON v.id=t.vehicle_id
        WHERE t.trip_date=? AND COALESCE(t.active,1)=1 AND t.status<>'cancelled'
        ORDER BY t.departure_time IS NULL,t.departure_time,t.id`, [serviceDate]);
      const count = (status: string) => overview.statuses.find(item => item.status === status)?.count ?? 0;
      return {
        serviceDate, timeZone: 'America/Vancouver', bookingScope: { date: query.date ?? null, serviceMode: query.serviceMode ?? null },
        summary: { pendingConfirmation: count('pending_confirmation'), confirmed: count('confirmed'), trips: trips.length, passengers: overview.passengers },
        attention: { pendingConfirmation: count('pending_confirmation'), missingDrivers: trips.filter(t => !t.driver_id || t.driver_id === '0').length, missingVehicles: trips.filter(t => !t.vehicle_id || t.vehicle_id === '0').length },
        statuses: overview.statuses, todayTrips: trips.slice(0, 5), upcomingBookings: overview.upcomingBookings,
      };
    });
  }
}
