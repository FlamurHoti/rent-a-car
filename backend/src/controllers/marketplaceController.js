const { prisma, rawPrisma } = require('../database');
const { ACTIVE_RESERVATION_STATUSES } = require('../utils/availability');
const { validateDateRange } = require('../utils/dateUtils');
const { sendBookingConfirmation, sendNewBookingAlert } = require('../utils/email');

const CAR_PUBLIC_SELECT = {
  id: true, brand: true, model: true, year: true, plateNumber: true,
  imageUrl: true, fuelType: true, transmission: true, pricePerDay: true, status: true,
};

async function listCompanies(_req, res) {
  const companies = await prisma.company.findMany({
    where: { cars: { some: { status: 'AVAILABLE' } } },
    select: { id: true, name: true, address: true, phone: true, _count: { select: { cars: { where: { status: 'AVAILABLE' } } } } },
    orderBy: { name: 'asc' },
  });
  res.json(companies);
}

async function listCars(req, res) {
  const { companyId } = req.params;
  const { startDate, endDate } = req.query;

  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
  if (!company) return res.status(404).json({ error: 'Company not found.' });

  const cars = await prisma.car.findMany({
    where: { companyId, status: 'AVAILABLE' },
    select: CAR_PUBLIC_SELECT,
    orderBy: [{ brand: 'asc' }, { model: 'asc' }],
  });

  if (startDate && endDate) {
    let range;
    try { range = validateDateRange(startDate, endDate); }
    catch (e) { return res.status(e.status).json({ error: e.error }); }

    const overlapping = await prisma.reservation.findMany({
      where: {
        companyId, status: { in: ['PENDING', 'CONFIRMED'] },
        OR: [
          { startDate: { lte: range.start }, endDate: { gt: range.start } },
          { startDate: { lt: range.end }, endDate: { gte: range.end } },
          { startDate: { gte: range.start }, endDate: { lte: range.end } },
        ],
      },
      select: { carId: true },
    });
    const busyCarIds = new Set(overlapping.map((r) => r.carId));
    return res.json({ company, cars: cars.filter((c) => !busyCarIds.has(c.id)), filtered: true });
  }

  res.json({ company, cars, filtered: false });
}

async function getCar(req, res) {
  const { companyId, carId } = req.params;
  const car = await prisma.car.findFirst({ where: { id: carId, companyId }, select: CAR_PUBLIC_SELECT });
  if (!car) return res.status(404).json({ error: 'Car not found.' });
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, phone: true } });
  res.json({ company, car });
}

async function createReservation(req, res) {
  // body.companyId QËLLIMISHT i hequr nga destructuring — input i pabesuar.
  // companyId derivohet nga car-i i lock-uar (mbrojtje ndaj tenant spoofing).
  const { carId, customerName, customerPhone, customerEmail, startDate, endDate, notes } = req.body;

  let range;
  try { range = validateDateRange(startDate, endDate, { rejectPast: true }); }
  catch (e) { return res.status(e.status).json({ error: e.error }); }

  let reservation;
  try {
    reservation = await rawPrisma.$transaction(async (tx) => {
      // Lock-im PARA se të dimë companyId. RLS-policy është permissive kur
      // s'ka setting (IS NULL OR '' → true) — qëllimisht për marketplace publik.
      const carRows = await tx.$queryRaw`
        SELECT id, "companyId", "pricePerDay", status
        FROM cars
        WHERE id = ${carId}
        FOR UPDATE
      `;
      if (!Array.isArray(carRows) || carRows.length === 0) {
        throw { __http: 404, error: 'Car not found.' };
      }
      const car = carRows[0];

      // Tani që dimë companyId nga DB, aktivizojmë RLS context për queries pasuese.
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${car.companyId}, true)`;

      // MAINTENANCE → 409 i fortë. 'RESERVED' nuk bllokon — overlap-check vendos.
      if (car.status === 'MAINTENANCE') {
        throw { __http: 409, error: 'Makina është në mirëmbajtje dhe nuk pranon rezervime.' };
      }

      const conflict = await tx.reservation.findFirst({
        where: {
          carId,
          companyId: car.companyId,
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
        throw { __http: 400, error: 'Invalid price calculation.' };
      }

      return tx.reservation.create({
        data: {
          companyId:     car.companyId,  // nga DB, jo nga body
          carId,
          customerName:  customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail?.toLowerCase().trim() || null,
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
    if (e && e.code === 'P2034') {
      return res.status(409).json({ error: 'Conflict detected, please retry.' });
    }
    throw e;
  }

  // Email jashtë tx. Audit publik s'shkon te ActivityLog (userId NOT NULL te schema);
  // rreshti Reservation + emailStatus janë audit i mjaftueshëm.
  const company = await rawPrisma.company.findUnique({
    where: { id: reservation.companyId },
    select: { id: true, name: true, email: true, phone: true },
  });

  // sendBookingConfirmation: await-ojmë sa të dimë statusin për të persistuar
  // në DB dhe për të shfaqur te customer-i. Funksioni s'throws më — kthen status,
  // pra booking-u NUK mund të rrëzohet nga email failure (parimi "fire-and-forget"
  // ruhet semantikisht).
  const requestId = req.id;
  const customerEmailStatus = await sendBookingConfirmation({
    reservation, car: reservation.car, company, requestId,
  });

  // Persistim statusi në DB për transparencë te UI. Jo-bllokues: nëse update
  // dështon, logohet por response-i vazhdon.
  const updated = await rawPrisma.reservation.update({
    where: { id: reservation.id },
    data:  { emailStatus: customerEmailStatus },
    include: { car: true },
  }).catch(err => {
    req.log.error(
      { event: 'email_status_persist_failed', err, reservationId: reservation.id },
      'failed to persist emailStatus'
    );
    return null;
  });

  // Alert ndaj kompanisë: fire-and-forget i mirëfilltë (funksioni logon vetë;
  // s'ka nevojë për .catch sepse s'throws më).
  sendNewBookingAlert({ reservation, car: reservation.car, company, requestId });

  res.status(201).json(updated || { ...reservation, emailStatus: customerEmailStatus });
}

module.exports = { listCompanies, listCars, getCar, createReservation };
