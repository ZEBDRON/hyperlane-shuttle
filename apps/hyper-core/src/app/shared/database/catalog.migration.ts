import { MigrationInterface, QueryRunner } from 'typeorm';

export const standardStopOwner = `(
  (point_type='airport' AND airport_id IS NOT NULL AND city_id IS NULL) OR
  (point_type='city' AND city_id IS NOT NULL AND airport_id IS NULL)
)`;

const airportToCity = "from_type='airport' AND to_type='city'";
const cityToAirport = "from_type='city' AND to_type='airport'";
export const routeProjection = {
  airport_id: `CASE WHEN ${airportToCity} THEN from_id WHEN ${cityToAirport} THEN to_id END`,
  city_id: `CASE WHEN ${airportToCity} THEN to_id WHEN ${cityToAirport} THEN from_id END`,
  direction: `CASE WHEN ${airportToCity} THEN 'airport_to_city' WHEN ${cityToAirport} THEN 'city_to_airport' END`,
};

export class Catalog1794000001000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await this.requireClean(runner, 'routes have invalid endpoints', `
      SELECT r.id FROM shuttle_routes r
      LEFT JOIN shuttle_airports fa ON r.from_type='airport' AND fa.id=r.from_id
      LEFT JOIN shuttle_cities fc ON r.from_type='city' AND fc.id=r.from_id
      LEFT JOIN shuttle_airports ta ON r.to_type='airport' AND ta.id=r.to_id
      LEFT JOIN shuttle_cities tc ON r.to_type='city' AND tc.id=r.to_id
      WHERE (fa.id IS NULL AND fc.id IS NULL) OR (ta.id IS NULL AND tc.id IS NULL)`);
    await this.requireClean(runner, 'standard stops have invalid owners', `
      SELECT id FROM shuttle_pickup_points WHERE user_address_id IS NULL AND NOT ${standardStopOwner}`);

    const timeText = "NULLIF(TRIM(departure_time_text),'')";
    const validText = `${timeText} REGEXP '^([01][0-9]|2[0-3]):[0-5][0-9]$'`;
    const textTime = `CASE WHEN ${validText} THEN CAST(CONCAT(${timeText},':00') AS TIME) END`;
    const canonical = `COALESCE(departure_time, SEC_TO_TIME(departure_minutes*60), ${textTime})`;
    await this.requireClean(runner, 'trip times are invalid, ambiguous or missing', `
      SELECT id FROM shuttle_trips WHERE ${canonical} IS NULL
        OR TIME_TO_SEC(${canonical}) NOT BETWEEN 0 AND 86399
        OR (departure_minutes IS NOT NULL AND departure_minutes <> FLOOR(TIME_TO_SEC(${canonical})/60))
        OR (${timeText} IS NOT NULL AND (NOT (${validText}) OR ${timeText} <> LEFT(${canonical},5)))`);

    const [busColumn] = await runner.query(`
      SELECT IS_NULLABLE FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shuttle_trips' AND COLUMN_NAME='bus_id'`);
    if (busColumn?.IS_NULLABLE === 'NO') throw new Error('Phase 3: legacy bus_id must allow unassigned trips');
    if (busColumn) await this.requireClean(runner, 'legacy bus assignments need a vehicle mapping',
      'SELECT id FROM shuttle_trips WHERE bus_id IS NOT NULL AND bus_id <> 0');

    // The stored projections populate existing rows and stay in sync with PHP writes.
    const columns = await runner.query(`
      SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
        AND TABLE_NAME='shuttle_routes' AND COLUMN_NAME IN ('airport_id','city_id','direction')`);
    if (columns.length === 0) {
      await runner.query(`ALTER TABLE shuttle_routes
        ADD COLUMN airport_id INT GENERATED ALWAYS AS (${routeProjection.airport_id}) STORED,
        ADD COLUMN city_id INT GENERATED ALWAYS AS (${routeProjection.city_id}) STORED,
        ADD COLUMN direction VARCHAR(15) GENERATED ALWAYS AS (${routeProjection.direction}) STORED,
        ADD CONSTRAINT fk_shuttle_routes_airport FOREIGN KEY (airport_id) REFERENCES shuttle_airports(id),
        ADD CONSTRAINT fk_shuttle_routes_city FOREIGN KEY (city_id) REFERENCES shuttle_cities(id)`);
    } else if (columns.length !== 3 || !await this.hasConstraint(runner, 'shuttle_routes', 'fk_shuttle_routes_airport') ||
      !await this.hasConstraint(runner, 'shuttle_routes', 'fk_shuttle_routes_city')) {
      throw new Error('Existing route normalization needs manual review');
    }

    if (!await this.hasConstraint(runner, 'shuttle_pickup_points', 'chk_shuttle_standard_stop_owner')) {
      await runner.query(`ALTER TABLE shuttle_pickup_points
        ADD CONSTRAINT chk_shuttle_standard_stop_owner CHECK (user_address_id IS NOT NULL OR ${standardStopOwner})`);
    }
    await runner.query(`UPDATE shuttle_trips SET departure_time=${canonical}, updated_at=updated_at WHERE departure_time IS NULL`);
  }

  private async hasConstraint(runner: QueryRunner, table: string, name: string) {
    const [row] = await runner.query(
      'SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND CONSTRAINT_NAME=?',
      [table, name],
    );
    return !!row;
  }

  private async requireClean(runner: QueryRunner, issue: string, query: string) {
    const [row] = await runner.query(`SELECT COUNT(*) AS affected FROM (${query}) phase_three_issues`);
    if (Number(row.affected) !== 0) throw new Error(`Phase 3: ${row.affected} ${issue}`);
  }

  async down() {
    throw new Error('Phase 3 rollback requires a reviewed restore or forward repair');
  }
}
