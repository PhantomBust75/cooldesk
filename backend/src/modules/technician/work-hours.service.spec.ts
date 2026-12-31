import { describe, expect, it } from '@jest/globals';
import { parseWorkHoursCsv } from './work-hours.service';

describe('parseWorkHoursCsv', () => {
  it('reads working days and days off, with day names or numbers', () => {
    const { rows, errors } = parseWorkHoursCsv(
      'email,weekday,start,end,day_off\n' +
        'Ali@Example.com,Mon,9:00,18:00,no\n' +
        'ali@example.com,5,,,yes\n' +
        'ali@example.com,sunday,10:30,14:00,\n',
    );
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { line: 2, email: 'ali@example.com', weekday: 1, isDayOff: false, startTime: '09:00', endTime: '18:00' },
      { line: 3, email: 'ali@example.com', weekday: 5, isDayOff: true, startTime: null, endTime: null },
      { line: 4, email: 'ali@example.com', weekday: 0, isDayOff: false, startTime: '10:30', endTime: '14:00' },
    ]);
  });

  it('copes with a spreadsheet export: BOM, Windows line ends, quotes and blank lines', () => {
    const { rows, errors } = parseWorkHoursCsv('\uFEFF"Email","Weekday","Start","End","Day off"\r\n\r\n"a@b.co","Tue","08:00","16:00","No"\r\n');
    expect(errors).toEqual([]);
    expect(rows).toEqual([{ line: 3, email: 'a@b.co', weekday: 2, isDayOff: false, startTime: '08:00', endTime: '16:00' }]);
  });

  it('skips a day left empty in the template, so that day stays as it is', () => {
    const { rows, errors } = parseWorkHoursCsv('email,weekday,start,end,day_off\na@b.co,Mon,,,\na@b.co,Tue,09:00,17:00,no\n');
    expect(errors).toEqual([]);
    expect(rows).toEqual([{ line: 3, email: 'a@b.co', weekday: 2, isDayOff: false, startTime: '09:00', endTime: '17:00' }]);
  });

  it('reports every bad line with its line number', () => {
    const { rows, errors } = parseWorkHoursCsv(
      'email,weekday,start,end,day_off\n' +
        ',Mon,09:00,18:00,no\n' +
        'a@b.co,Funday,09:00,18:00,no\n' +
        'a@b.co,Mon,18:00,09:00,no\n' +
        'a@b.co,Tue,9am,18:00,no\n' +
        'a@b.co,Wed,09:00,18:00,maybe\n' +
        'a@b.co,Thu,09:00,18:00,no\n' +
        'A@B.CO,thursday,10:00,18:00,no\n',
    );
    expect(rows).toHaveLength(1);
    expect(errors).toEqual([
      { line: 2, message: 'Email is missing.' },
      { line: 3, message: 'Weekday "Funday" is not a day. Use Mon to Sun, or 0 (Sunday) to 6 (Saturday).' },
      { line: 4, message: 'End time must be after the start time.' },
      { line: 5, message: 'Start time "9am" must be like 09:00 (24-hour clock).' },
      { line: 6, message: 'Day off must be yes or no, not "maybe".' },
      { line: 8, message: 'Thursday for a@b.co is already on line 7.' },
    ]);
  });

  it('needs the header row so columns cannot be mixed up', () => {
    expect(parseWorkHoursCsv('a@b.co,Mon,09:00,18:00,no\n').errors).toEqual([
      { line: 1, message: 'The first line must be the headings: email, weekday, start, end, day_off.' },
    ]);
    expect(parseWorkHoursCsv('').errors).toEqual([{ line: 1, message: 'The file is empty.' }]);
  });
});
