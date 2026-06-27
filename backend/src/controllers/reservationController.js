const { prisma, rawPrisma } = require('../database');
const { logActivity } = require('../utils/activityLog');
const { isCarAvailable, ACTIVE_RESERVATION_STATUSES } = require('../utils/availability');
const { validateDateRange } = require('../utils/dateUtils');

const CAR_SUMMARY = { select: { id: true, brand: true, model: true, plateNumber: true, pricePerDay: true } };

async function list(req, res) {
  const { status, carId, from, to } = req.query;
  const where = { companyId: req.companyId };
  if (status) where.status = status;
  if (carId) where.carId = carId;
  if (from) { const d = new Date(from); if (!isNaN(d.getTime())) where.endDate = { gte: d }; }
  if (to) { const d = new Date(to); if (!isNaN(d.getTime())) where.startDate = { lte: d }; }
  const reservations = await prisma.reservation.findMany({
    where,
    select: {
      id: true, carId: true, customerName: true, customerPhone: true,
      startDate: true, endDate: true, totalPrice: true, status: true, notes: true, createdAt: true,
      car: CAR_SUMMARY,
    },
    orderBy: { startDate: 'desc' },
  });
  res.json(reservations);
}

async function getById(req, res) {
  const reservation = await prisma.reservation.findFirst({
    where: { id: req.params.id, companyId: req.companyId },
    include: { car: true },
  });
  if (!reservation) return res.status(404).json({ error: 'Reservation not found.' });
  res.json(reservation);
}

async function create(req, res) {
  const { carId, customerName, customerPhone, startDate, endDate, notes } = req.body;
  const { companyId } = req;

  let range;
  try { range = validateDateRange(startDate, endDate); }
  catch (e) { return res.status(e.status).json({ error: e.error }); }

  let reservation;
  try {
    reservation = await rawPrisma.$transaction(async (tx) => {
      // SET LOCAL: e sigurt në PgBouncer transaction pooling.
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;

      // Lock i rresht-it të makinës — serializon vetëm bookimet për këtë car_id.
      const carRows = await tx.$queryRaw`
        SELECT id, "pricePerDay"
        FROM cars
        WHERE id = ${carId} AND "companyId" = ${companyId}
        FOR UPDATE
      `;
      if (!Array.isArray(carRows) || carRows.length === 0) {
        throw { __http: 404, error: 'Car not found.' };
      }
      const car = carRows[0];

      // Overlap-check EXCLUSIVE: [s1,e1) ∩ [s2,e2) ⇔ s1 < e2 AND s2 < e1.
      const conflict = await tx.reservation.findFirst({
        where: {
          carId,
          companyId,
          status: { in: ACTIVE_RESERVATION_STATUSES },
          startDate: { lt: range.end },
          endDate:   { gt: range.start },
        },
        select: { id: true },
      });
      if (conflict) {
        throw { __http: 409, error: 'Makina është e rezervuar tashmë për periudhën e zgjedhur.' };
      }

      const totalPrice = Number(car.pricePerDay) * range.days;
      if (!Number.isFinite(totalPrice) || totalPrice <= 0) {
        throw { __http: 400, error: 'Invalid total price calculation.' };
      }

      return tx.reservation.create({
        data: {
          companyId,
          carId,
          customerName:  customerName.trim(),
          customerPhone: customerPhone.trim(),
          startDate:     range.start,
          endDate:       range.end,
          totalPrice,
          status:        'PENDING',
          notes:         notes?.trim() || null,
        },
        include: { car: true },
      });
    }, { maxWait: 5_000, timeout: 10_000 });
  } catch (e) {
    if (e && typeof e === 'object' && Number.isInteger(e.__http)) {
      return res.status(e.__http).json({ error: e.error });
    }
    // Defense-only: P2034 mund të dalë vetëm nga deadlock ekzotik me strategjinë A.
    if (e && e.code === 'P2034') {
      return res.status(409).json({ error: 'Conflict detected, please retry.' });
    }
    throw e;
  }

  // Activity log jashtë tx-it: jo-bllokues, dështimi i tij nuk rrëzon bookingun.
  logActivity({
    userId: req.user.id,
    companyId,
    action: 'reservation_created',
    entityType: 'reservation',
    entityId: reservation.id,
    details: { customerName, carId },
  });

  res.status(201).json(reservation);
}

async function update(req, res) {
  const reservationId = req.params.id;
  const { companyId } = req;
  const { startDate, endDate, status, customerName, customerPhone, notes } = req.body;

  let reservation;
  try {
    reservation = await rawPrisma.$transaction(async (tx) => {
      // SET LOCAL: tx-scoped, i sigurt në PgBouncer transaction pooling.
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;

      // Re-fetch brenda tx — tenant-guard eksplicit (404 nëse i një tenanti tjetër).
      const existing = await tx.reservation.findFirst({
        where: { id: reservationId, companyId },
        select: {
          id: true, carId: true, startDate: true, endDate: true, status: true,
          car: { select: { id: true, pricePerDay: true } },
        },
      });
      if (!existing) {
        throw { __http: 404, error: 'Reservation not found.' };
      }

      // carId NUK lejohet të ndryshojë në update (s'është në req.body destructure).
      // FOR UPDATE mbi car-in ekzistues — serializon me çdo create/update tjetër për këtë makinë.
      const carRows = await tx.$queryRaw`
        SELECT id, "pricePerDay"
        FROM cars
        WHERE id = ${existing.carId} AND "companyId" = ${companyId}
        FOR UPDATE
      `;
      if (!Array.isArray(carRows) || carRows.length === 0) {
        throw { __http: 404, error: 'Car not found.' };
      }
      const car = carRows[0];

      // Llogarit range përfundimtar (datat e reja ose ato ekzistuese).
      const newStartStr = startDate || existing.startDate.toISOString();
      const newEndStr   = endDate   || existing.endDate.toISOString();
      let range;
      try { range = validateDateRange(newStartStr, newEndStr); }
      catch (e) { throw { __http: e.status, error: e.error }; }

      // Overlap-check kur status-i PËRFUNDIMTAR është aktiv (PENDING/CONFIRMED).
      // Vendim: jo vetëm kur datat ndryshojnë — sepse status-resurrection
      // (p.sh. CANCELLED → PENDING me të njëjtat data) mund të krijojë konflikt
      // me një rezervim që u krijua ndërkohë. Overhead = 1 query, neglizhibël.
      // EXCLUDE-SELF: id: { not: existing.id } parandalon rezervimin të gjejë veten.
      const finalStatus = status || existing.status;
      if (ACTIVE_RESERVATION_STATUSES.includes(finalStatus)) {
        const conflict = await tx.reservation.findFirst({
          where: {
            carId: existing.carId,
            companyId,
            id: { not: existing.id },
            status: { in: ACTIVE_RESERVATION_STATUSES },
            startDate: { lt: range.end },
            endDate:   { gt: range.start },
          },
          select: { id: true },
        });
        if (conflict) {
          throw { __http: 409, error: 'Makina është e rezervuar tashmë për periudhën e zgjedhur.' };
        }
      }

      const totalPrice = Number(car.pricePerDay) * range.days;
      if (!Number.isFinite(totalPrice) || totalPrice <= 0) {
        throw { __http: 400, error: 'Invalid total price calculation.' };
      }

      // Update i sigurt: findFirst më sipër konfirmoi tenant-ownership,
      // dhe set_config aktivizoi RLS policy si mbrojtje shtesë në DB.
      return tx.reservation.update({
        where: { id: reservationId },
        data: {
          ...(startDate && { startDate: range.start }),
          ...(endDate && { endDate: range.end }),
          ...(status && { status }),
          ...(customerName !== undefined && { customerName: customerName.trim() }),
          ...(customerPhone !== undefined && { customerPhone: customerPhone.trim() }),
          ...(notes !== undefined && { notes: notes?.trim() || null }),
          totalPrice,
        },
        include: { car: true },
      });
    }, { maxWait: 5_000, timeout: 10_000 });
  } catch (e) {
    if (e && typeof e === 'object' && Number.isInteger(e.__http)) {
      return res.status(e.__http).json({ error: e.error });
    }
    if (e && e.code === 'P2034') {
      return res.status(409).json({ error: 'Conflict detected, please retry.' });
    }
    throw e;
  }

  logActivity({
    userId: req.user.id,
    companyId,
    action: 'reservation_updated',
    entityType: 'reservation',
    entityId: reservation.id,
    details: { customerName: reservation.customerName },
  });

  res.json(reservation);
}

async function remove(req, res) {
  const existing = await prisma.reservation.findFirst({
    where: { id: req.params.id, companyId: req.companyId },
    select: { id: true, customerName: true },
  });
  if (!existing) return res.status(404).json({ error: 'Reservation not found.' });
  await prisma.reservation.delete({ where: { id: req.params.id } });
  await logActivity({ userId: req.user.id, companyId: req.companyId, action: 'reservation_deleted', entityType: 'reservation', entityId: req.params.id, details: { customerName: existing.customerName } });
  res.status(204).send();
}

async function checkAvailability(req, res) {
  const { carId, startDate, endDate, excludeReservationId } = req.query;
  if (!carId || !startDate || !endDate) return res.status(400).json({ error: 'carId, startDate, endDate required.' });
  try { validateDateRange(startDate, endDate); }
  catch (e) { return res.status(e.status).json({ error: e.error }); }
  const available = await isCarAvailable(carId, startDate, endDate, excludeReservationId || null);
  res.json({ available });
}

module.exports = { list, getById, create, update, remove, checkAvailability };
