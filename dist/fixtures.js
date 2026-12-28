// All messages, priorities, and incidents in this file are fictional.

/**
 * Deterministic offline scenario. Synchronize changed fixtures with the CSV and
 * JSON examples and tests. Never substitute real records in this shipped script.
 */
const Demo = (() => {
  /**
   * These are illustrative P1 to P3 rules. Import a customer file through Edit rules
   * to evaluate different priorities without overwriting the defaults.
   */
  const rules = [
    { keyword: 'evacuation request', priority: 'P1' },
    { keyword: 'medical support', priority: 'P1' },
    { keyword: 'bridge closed', priority: 'P1' },
    { keyword: 'flash flood', priority: 'P2' },
    { keyword: 'water delivery', priority: 'P2' },
    { keyword: 'power outage', priority: 'P2' },
    { keyword: 'shelter capacity', priority: 'P3' },
    { keyword: 'road inspection', priority: 'P3' },
  ];
  const rooms = { field: 'Field reports', logistics: 'Logistics', desk: 'Coordination' };

  /**
   * Each tuple contains a label, latitude and longitude. A null site produces a
   * message that is searchable but has no map pin.
   */
  const places = {
    Mesa: ['Grand Junction', 39.06, -108.55],
    North: ['Fort Collins', 40.59, -105.08],
    East: ['Limon', 39.26, -103.69],
    West: ['Glenwood Springs', 39.55, -107.32],
    South: ['Pueblo', 38.25, -104.61],
    Valley: ['Alamosa', 37.47, -105.87],
    Center: ['Denver', 39.74, -104.99],
    Peak: ['Colorado Springs', 38.83, -104.82],
    Hills: ['Durango', 37.28, -107.88],
    Plains: ['Sterling', 40.62, -103.21],
    Canyon: ['Cañon City', 38.44, -105.24],
    River: ['Salida', 38.53, -106.0],
  };
  const snapshot = '2026-12-10T15:00:00Z';

  /**
   * Convert a relative age in minutes to a UTC instant. Negative values occur after
   * the initial snapshot. Reusing an event label links posts for the customer
   * demonstration.
   */
  function message(id, room, age, event, site, text, exercise = false) {
    const [location, lat, lon] = places[site] || [];
    return {
      room_id: room,
      room_name: rooms[room],
      message_id: String(id),
      timestamp: new Date(Date.parse(snapshot) - age * 60000).toISOString(),
      sender: { field: 'Field desk', logistics: 'Supply desk', desk: 'Duty coordinator' }[room],
      text,
      event,
      location,
      lat,
      lon,
      exercise,
    };
  }

  /**
   * The initial set spans three rooms with two explicitly tagged exercises. Keep IDs
   * stable when testing whether marks survive a reload.
   */
  const messages = [
    message(
      101,
      'field',
      2,
      'River crossing',
      'West',
      'Bridge closed after the river rose overnight. Please confirm the alternate route before the next delivery.'
    ),
    message(
      91,
      'logistics',
      4,
      'South shelter',
      'South',
      'Medical support needed at the south shelter. The regular team is delayed by the road closure.'
    ),
    message(
      52,
      'desk',
      5,
      'River crossing',
      null,
      'The next delivery is on hold pending confirmation of the alternate route.'
    ),
    message(
      100,
      'field',
      8,
      'North creek',
      'North',
      'Evacuation request for residents near the north creek. Water has reached the first floor.'
    ),
    message(
      90,
      'logistics',
      10,
      'Supply run',
      'Center',
      'Water delivery for the east shelter leaves the warehouse in 20 minutes.'
    ),
    message(
      51,
      'desk',
      12,
      'South shelter',
      'Peak',
      'A second team is available for the south shelter. Please confirm the arrival time.'
    ),
    message(
      99,
      'field',
      15,
      'Mesa utilities',
      'Mesa',
      'Power outage near the west clinic. The backup generator is running.'
    ),
    message(
      89,
      'logistics',
      19,
      'North creek',
      null,
      'Two buses are available for residents near the north creek. Awaiting a pickup location.'
    ),
    message(
      50,
      'desk',
      23,
      'West valley',
      'River',
      'Flash flood report received from the valley. Checking whether the trail is still open.'
    ),
    message(
      98,
      'field',
      29,
      'East shelter',
      'East',
      'Shelter capacity is down to 12 open beds. A second site can open this evening.'
    ),
    message(
      88,
      'logistics',
      33,
      'East shelter',
      null,
      'The east shelter has enough blankets for tonight. Water delivery still pending.'
    ),
    message(
      49,
      'desk',
      37,
      'Mesa utilities',
      'Hills',
      'The backup generator has enough fuel for six hours. Next update at the shift change.'
    ),
    message(
      97,
      'field',
      46,
      'South access',
      'Canyon',
      'Road inspection has started along the south approach. The crew will send an update.'
    ),
    message(
      87,
      'logistics',
      58,
      'Valley clinic',
      'Valley',
      'The south clinic confirmed receipt of the supply shipment.'
    ),
    message(
      48,
      'desk',
      65,
      'Supply run',
      null,
      'Please confirm the arrival time for the east shelter supplies.'
    ),
    message(
      96,
      'field',
      81,
      'Plains access',
      'Plains',
      'Road inspection complete on the county line. Both lanes are open.'
    ),
    message(
      86,
      'logistics',
      135,
      'Shift handoff',
      null,
      'Shift log posted. All vehicle keys are with the incoming team.'
    ),
    message(
      47,
      'desk',
      206,
      'Shift handoff',
      null,
      'The day shift will take over the supply desk after the morning briefing.'
    ),
    message(
      95,
      'field',
      1,
      'Exercise inject',
      'Center',
      'EXERCISE ONLY. Medical support requested at the training site. No response required.',
      true
    ),
    message(
      46,
      'desk',
      25,
      'Exercise inject',
      null,
      'EXERCISE ONLY. Simulate an evacuation request and record the acknowledgment.',
      true
    ),
  ];

  /**
   * Next update appends these records one at a time. The first connects the third
   * room to the River crossing event.
   */
  const updates = [
    message(
      92,
      'logistics',
      -1,
      'River crossing',
      null,
      'Alternate route confirmed. The next delivery can depart at 15:15 UTC.'
    ),
    message(
      53,
      'desk',
      -2,
      'North creek',
      null,
      'North creek pickup confirmed. Both buses are en route to the shelter.'
    ),
    message(
      102,
      'field',
      -3,
      'South shelter',
      'South',
      'Medical support has arrived at the south shelter. No further assistance requested.'
    ),
  ];
  return { messages, updates, rules, snapshot };
})();
