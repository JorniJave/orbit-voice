'use strict';

/** Shared RTC region list for slash commands and in-room hub selects. */
const REGION_CHOICES = [
  { name: 'Авто', value: 'auto' },
  { name: 'Brazil', value: 'brazil' },
  { name: 'Hong Kong', value: 'hongkong' },
  { name: 'India', value: 'india' },
  { name: 'Japan', value: 'japan' },
  { name: 'Rotterdam', value: 'rotterdam' },
  { name: 'Russia', value: 'russia' },
  { name: 'Singapore', value: 'singapore' },
  { name: 'South Africa', value: 'southafrica' },
  { name: 'Sydney', value: 'sydney' },
  { name: 'US Central', value: 'us-central' },
  { name: 'US East', value: 'us-east' },
  { name: 'US South', value: 'us-south' },
  { name: 'US West', value: 'us-west' },
];

function regionLabel(value) {
  if (!value || value === 'auto') return 'Авто';
  const row = REGION_CHOICES.find((c) => c.value === value);
  return row?.name || value;
}

module.exports = { REGION_CHOICES, regionLabel };