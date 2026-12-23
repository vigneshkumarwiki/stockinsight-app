/**
 * STOCKINSIGHT V2.0 Authoritative NSE Trading Holidays & Special Sessions
 * Covers calendar years 2016 through 2027 according to official NSE holiday circulars.
 * 
 * Strict Invariants:
 * 1. Static, version-controlled repository data (zero external scrapers or dynamic fetchers).
 * 2. Precedence hierarchy: SPECIAL_SESSION -> HOLIDAY -> WEEKEND -> Normal Intraday Schedule.
 * 3. Non-authoritative defensive fallback for dates outside 2016-2027 with logged boundary warning.
 */

export interface NseSpecialSession {
  date: string; // 'YYYY-MM-DD'
  name: string;
  preOpenStart: string; // 'HH:mm'
  marketOpen: string;   // 'HH:mm'
  marketClose: string;  // 'HH:mm'
}

export interface NseHolidayInfo {
  date: string; // 'YYYY-MM-DD'
  name: string;
  isTradingHoliday: boolean;
  specialSession?: NseSpecialSession;
}

/**
 * Official NSE Trading Holidays for Calendar Year 2016
 */
export const NSE_HOLIDAYS_2016: Record<string, string> = {
  '2016-01-26': 'Republic Day',
  '2016-03-07': 'Mahashivratri',
  '2016-03-24': 'Holi',
  '2016-03-25': 'Good Friday',
  '2016-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2016-04-15': 'Ram Navami',
  '2016-04-19': 'Mahavir Jayanti',
  '2016-07-06': 'Id-Ul-Fitr (Ramzan ID)',
  '2016-08-15': 'Independence Day',
  '2016-09-05': 'Ganesh Chaturthi',
  '2016-09-13': 'Bakri Id',
  '2016-10-11': 'Dussehra',
  '2016-10-12': 'Muharram',
  '2016-10-31': 'Diwali Balipratipada',
  '2016-11-14': 'Guru Nanak Jayanti',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2017
 */
export const NSE_HOLIDAYS_2017: Record<string, string> = {
  '2017-01-26': 'Republic Day',
  '2017-02-24': 'Mahashivratri',
  '2017-03-13': 'Holi',
  '2017-04-04': 'Ram Navami',
  '2017-04-14': 'Dr. Baba Saheb Ambedkar Jayanti / Good Friday',
  '2017-05-01': 'Maharashtra Day',
  '2017-06-26': 'Id-Ul-Fitr (Ramzan ID)',
  '2017-08-15': 'Independence Day',
  '2017-08-25': 'Ganesh Chaturthi',
  '2017-10-02': 'Mahatma Gandhi Jayanti',
  '2017-10-19': 'Diwali Laxmi Pujan (Regular Trading Closed)',
  '2017-10-20': 'Diwali Balipratipada',
  '2017-12-25': 'Christmas',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2018
 */
export const NSE_HOLIDAYS_2018: Record<string, string> = {
  '2018-01-26': 'Republic Day',
  '2018-02-13': 'Mahashivratri',
  '2018-03-02': 'Holi',
  '2018-03-29': 'Mahavir Jayanti',
  '2018-03-30': 'Good Friday',
  '2018-05-01': 'Maharashtra Day',
  '2018-08-15': 'Independence Day',
  '2018-08-22': 'Bakri Id',
  '2018-09-13': 'Ganesh Chaturthi',
  '2018-09-20': 'Moharram',
  '2018-10-02': 'Mahatma Gandhi Jayanti',
  '2018-10-18': 'Dussehra',
  '2018-11-07': 'Diwali Laxmi Pujan (Regular Trading Closed)',
  '2018-11-08': 'Diwali Balipratipada',
  '2018-11-23': 'Guru Nanak Jayanti',
  '2018-12-25': 'Christmas',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2019
 */
export const NSE_HOLIDAYS_2019: Record<string, string> = {
  '2019-03-04': 'Mahashivratri',
  '2019-03-21': 'Holi',
  '2019-04-17': 'Mahavir Jayanti',
  '2019-04-19': 'Good Friday',
  '2019-04-29': 'Mumbai Lok Sabha Election Day',
  '2019-05-01': 'Maharashtra Day',
  '2019-06-05': 'Id-Ul-Fitr (Ramzan ID)',
  '2019-08-12': 'Bakri Id',
  '2019-08-15': 'Independence Day',
  '2019-09-02': 'Ganesh Chaturthi',
  '2019-09-10': 'Moharram',
  '2019-10-02': 'Mahatma Gandhi Jayanti',
  '2019-10-08': 'Dussehra',
  '2019-10-21': 'Maharashtra Legislative Assembly Election Day',
  '2019-10-28': 'Diwali Balipratipada',
  '2019-11-12': 'Gurunanak Jayanti',
  '2019-12-25': 'Christmas',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2020
 */
export const NSE_HOLIDAYS_2020: Record<string, string> = {
  '2020-02-21': 'Mahashivratri',
  '2020-03-10': 'Holi',
  '2020-04-02': 'Ram Navami',
  '2020-04-06': 'Mahavir Jayanti',
  '2020-04-10': 'Good Friday',
  '2020-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2020-05-01': 'Maharashtra Day',
  '2020-05-25': 'Id-Ul-Fitr (Ramzan ID)',
  '2020-10-02': 'Mahatma Gandhi Jayanti',
  '2020-11-16': 'Diwali Balipratipada',
  '2020-11-30': 'Gurunanak Jayanti',
  '2020-12-25': 'Christmas',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2021
 */
export const NSE_HOLIDAYS_2021: Record<string, string> = {
  '2021-01-26': 'Republic Day',
  '2021-03-11': 'Mahashivratri',
  '2021-03-29': 'Holi',
  '2021-04-02': 'Good Friday',
  '2021-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2021-04-21': 'Ram Navami',
  '2021-05-13': 'Id-Ul-Fitr (Ramzan ID)',
  '2021-07-21': 'Bakri Id',
  '2021-08-19': 'Moharram',
  '2021-09-10': 'Ganesh Chaturthi',
  '2021-10-15': 'Dussehra',
  '2021-11-04': 'Diwali Laxmi Pujan (Regular Trading Closed)',
  '2021-11-05': 'Diwali Balipratipada',
  '2021-11-19': 'Gurunanak Jayanti',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2022
 */
export const NSE_HOLIDAYS_2022: Record<string, string> = {
  '2022-01-26': 'Republic Day',
  '2022-03-01': 'Mahashivratri',
  '2022-03-18': 'Holi',
  '2022-04-14': 'Dr. Baba Saheb Ambedkar Jayanti / Mahavir Jayanti',
  '2022-04-15': 'Good Friday',
  '2022-05-03': 'Id-Ul-Fitr (Ramzan ID)',
  '2022-08-09': 'Moharram',
  '2022-08-15': 'Independence Day',
  '2022-08-31': 'Ganesh Chaturthi',
  '2022-10-05': 'Dussehra',
  '2022-10-24': 'Diwali Laxmi Pujan (Regular Trading Closed)',
  '2022-10-26': 'Diwali Balipratipada',
  '2022-11-08': 'Gurunanak Jayanti',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2023
 */
export const NSE_HOLIDAYS_2023: Record<string, string> = {
  '2023-01-26': 'Republic Day',
  '2023-03-07': 'Holi',
  '2023-03-30': 'Ram Navami',
  '2023-04-04': 'Mahavir Jayanti',
  '2023-04-07': 'Good Friday',
  '2023-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2023-05-01': 'Maharashtra Day',
  '2023-06-29': 'Bakri Id (Eid-ul-Adha)',
  '2023-08-15': 'Independence Day',
  '2023-09-19': 'Ganesh Chaturthi',
  '2023-10-02': 'Mahatma Gandhi Jayanti',
  '2023-10-24': 'Dussehra',
  '2023-11-14': 'Diwali Balipratipada',
  '2023-11-27': 'Gurunanak Jayanti',
  '2023-12-25': 'Christmas',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2024
 * (Includes Jan 22 Ram Mandir Pran Pratishtha and May 20 Mumbai Parliamentary Election closures)
 */
export const NSE_HOLIDAYS_2024: Record<string, string> = {
  '2024-01-22': 'Ram Mandir Pran Pratishtha Ceremony',
  '2024-01-26': 'Republic Day',
  '2024-03-08': 'Mahashivratri',
  '2024-03-25': 'Holi',
  '2024-03-29': 'Good Friday',
  '2024-04-11': 'Id-Ul-Fitr (Ramadan Eid)',
  '2024-04-17': 'Shri Ram Navmi',
  '2024-05-01': 'Maharashtra Day',
  '2024-05-20': 'Mumbai Lok Sabha Election Day',
  '2024-06-17': 'Bakri Id',
  '2024-07-17': 'Moharram',
  '2024-08-15': 'Independence Day / Parsi New Year',
  '2024-10-02': 'Mahatma Gandhi Jayanti',
  '2024-11-01': 'Diwali Laxmi Pujan (Regular Trading Closed)',
  '2024-11-15': 'Gurunanak Jayanti',
  '2024-11-20': 'Maharashtra Legislative Assembly Election Day',
  '2024-12-25': 'Christmas',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2025
 */
export const NSE_HOLIDAYS_2025: Record<string, string> = {
  '2025-02-26': 'Mahashivratri',
  '2025-03-14': 'Holi',
  '2025-03-31': 'Id-Ul-Fitr',
  '2025-04-10': 'Mahavir Jayanti',
  '2025-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2025-04-18': 'Good Friday',
  '2025-05-01': 'Maharashtra Day',
  '2025-08-15': 'Independence Day',
  '2025-08-27': 'Ganesh Chaturthi',
  '2025-10-02': 'Mahatma Gandhi Jayanti / Dussehra',
  '2025-10-21': 'Diwali Laxmi Pujan (Regular Trading Closed)',
  '2025-10-22': 'Diwali Balipratipada',
  '2025-11-05': 'Prakash Gurpurb Sri Guru Nanak Dev',
  '2025-12-25': 'Christmas',
};

/**
 * Official NSE Trading Holidays for Calendar Year 2026
 */
export const NSE_HOLIDAYS_2026: Record<string, string> = {
  '2026-01-15': 'Municipal Corporation Election - Maharashtra',
  '2026-01-26': 'Republic Day',
  '2026-03-03': 'Holi',
  '2026-03-26': 'Shri Ram Navami',
  '2026-03-31': 'Shri Mahavir Jayanti',
  '2026-04-03': 'Good Friday',
  '2026-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2026-05-01': 'Maharashtra Day',
  '2026-05-28': 'Bakri Id',
  '2026-06-26': 'Muharram',
  '2026-09-14': 'Ganesh Chaturthi',
  '2026-10-02': 'Mahatma Gandhi Jayanti',
  '2026-10-20': 'Dussehra',
  '2026-11-08': 'Diwali Laxmi Pujan (Regular Trading Closed)',
  '2026-11-10': 'Diwali Balipratipada',
  '2026-11-24': 'Guru Nanak Jayanti',
  '2026-12-25': 'Christmas',
};


/**
 * Provisional NSE Trading Holidays for Calendar Year 2027
 * (Tentative weekday closures; update once NSE publishes the official Dec 2026 circular.)
 */
export const NSE_HOLIDAYS_2027: Record<string, string> = {
  '2027-01-26': 'Republic Day',
  '2027-03-10': 'Id-Ul-Fitr (Ramzan Id)',
  '2027-03-22': 'Holi',
  '2027-03-26': 'Good Friday',
  '2027-04-14': 'Dr. Baba Saheb Ambedkar Jayanti',
  '2027-04-15': 'Shri Ram Navami',
  '2027-04-19': 'Shri Mahavir Jayanti',
  '2027-05-17': 'Bakri Id',
  '2027-06-16': 'Muharram',
  '2027-10-29': 'Diwali Laxmi Pujan (Regular Trading Closed)',
};

/**
 * Pre-announced NSE Special Trading Sessions (Diwali Muhurat Trading, PR->DR Switchover & Budget Sessions)
 */
export const NSE_SPECIAL_SESSIONS: Record<string, NseSpecialSession> = {
  '2016-10-30': {
    date: '2016-10-30',
    name: 'Diwali Muhurat Trading 2016 (Sunday)',
    preOpenStart: '18:15',
    marketOpen: '18:30',
    marketClose: '19:30',
  },
  '2017-10-19': {
    date: '2017-10-19',
    name: 'Diwali Muhurat Trading 2017',
    preOpenStart: '18:15',
    marketOpen: '18:30',
    marketClose: '19:30',
  },
  '2018-11-07': {
    date: '2018-11-07',
    name: 'Diwali Muhurat Trading 2018',
    preOpenStart: '17:00',
    marketOpen: '17:30',
    marketClose: '18:30',
  },
  '2019-10-27': {
    date: '2019-10-27',
    name: 'Diwali Muhurat Trading 2019 (Sunday)',
    preOpenStart: '18:00',
    marketOpen: '18:15',
    marketClose: '19:15',
  },
  '2020-11-14': {
    date: '2020-11-14',
    name: 'Diwali Muhurat Trading 2020 (Saturday)',
    preOpenStart: '18:00',
    marketOpen: '18:15',
    marketClose: '19:15',
  },
  '2021-11-04': {
    date: '2021-11-04',
    name: 'Diwali Muhurat Trading 2021',
    preOpenStart: '18:00',
    marketOpen: '18:15',
    marketClose: '19:15',
  },
  '2022-10-24': {
    date: '2022-10-24',
    name: 'Diwali Muhurat Trading 2022',
    preOpenStart: '18:00',
    marketOpen: '18:15',
    marketClose: '19:15',
  },
  '2023-11-12': {
    date: '2023-11-12',
    name: 'Diwali Muhurat Trading 2023 (Sunday)',
    preOpenStart: '17:45',
    marketOpen: '18:00',
    marketClose: '19:00',
  },
  '2024-01-20': {
    date: '2024-01-20',
    name: 'Special Live Trading Session (PR to DR Switchover)',
    preOpenStart: '09:00',
    marketOpen: '09:15',
    marketClose: '12:30',
  },
  '2024-03-02': {
    date: '2024-03-02',
    name: 'Special Live Trading Session (PR to DR Switchover)',
    preOpenStart: '09:00',
    marketOpen: '09:15',
    marketClose: '12:30',
  },
  '2024-05-18': {
    date: '2024-05-18',
    name: 'Special Live Trading Session (PR to DR Switchover)',
    preOpenStart: '09:00',
    marketOpen: '09:15',
    marketClose: '12:30',
  },
  '2024-11-01': {
    date: '2024-11-01',
    name: 'Diwali Muhurat Trading 2024',
    preOpenStart: '17:45',
    marketOpen: '18:00',
    marketClose: '19:00',
  },
  '2025-02-01': {
    date: '2025-02-01',
    name: 'Union Budget Special Live Trading Session (Saturday)',
    preOpenStart: '09:00',
    marketOpen: '09:15',
    marketClose: '15:30',
  },
  '2025-10-21': {
    date: '2025-10-21',
    name: 'Diwali Muhurat Trading 2025',
    preOpenStart: '18:00',
    marketOpen: '18:15',
    marketClose: '19:15',
  },
  '2026-11-08': {
    date: '2026-11-08',
    name: 'Diwali Muhurat Trading 2026',
    preOpenStart: '18:00',
    marketOpen: '18:15',
    marketClose: '19:15',
  },
};

/**
 * Calendar coverage boundary dates
 */
export const AUTHORITATIVE_CALENDAR_START = '2016-01-01';
export const AUTHORITATIVE_CALENDAR_END = '2027-12-31';

let boundaryWarningLogged = false;

const HOLIDAY_TABLES_BY_YEAR: Record<string, Record<string, string>> = {
  '2016': NSE_HOLIDAYS_2016,
  '2017': NSE_HOLIDAYS_2017,
  '2018': NSE_HOLIDAYS_2018,
  '2019': NSE_HOLIDAYS_2019,
  '2020': NSE_HOLIDAYS_2020,
  '2021': NSE_HOLIDAYS_2021,
  '2022': NSE_HOLIDAYS_2022,
  '2023': NSE_HOLIDAYS_2023,
  '2024': NSE_HOLIDAYS_2024,
  '2025': NSE_HOLIDAYS_2025,
  '2026': NSE_HOLIDAYS_2026,
  '2027': NSE_HOLIDAYS_2027,
};

/**
 * Returns holiday information for a given IST date ('YYYY-MM-DD').
 */
export function getNseHolidayInfo(dateStr: string): NseHolidayInfo | null {
  const year = dateStr.slice(0, 4);
  const yearTable = HOLIDAY_TABLES_BY_YEAR[year];

  if (!yearTable) {
    if (!boundaryWarningLogged && (dateStr < AUTHORITATIVE_CALENDAR_START || dateStr > AUTHORITATIVE_CALENDAR_END)) {
      console.warn(
        `[NseCalendar] Date ${dateStr} is outside authoritative calendar (${AUTHORITATIVE_CALENDAR_START} to ${AUTHORITATIVE_CALENDAR_END}). Applying defensive weekday fallback.`
      );
      boundaryWarningLogged = true;
    }
    return null;
  }

  const holidayName = yearTable[dateStr];
  const specialSession = NSE_SPECIAL_SESSIONS[dateStr];

  if (!holidayName && !specialSession) {
    return null;
  }

  return {
    date: dateStr,
    name: holidayName || specialSession?.name || 'NSE Holiday',
    isTradingHoliday: Boolean(holidayName),
    specialSession,
  };
}

/**
 * Determines if a given date string ('YYYY-MM-DD') is an official NSE trading holiday.
 */
export function isNseTradingHoliday(dateStr: string): boolean {
  const info = getNseHolidayInfo(dateStr);
  return Boolean(info?.isTradingHoliday);
}

/**
 * Returns special session details if a special session is scheduled for the date.
 */
export function getNseSpecialSession(dateStr: string): NseSpecialSession | null {
  return NSE_SPECIAL_SESSIONS[dateStr] || null;
}
