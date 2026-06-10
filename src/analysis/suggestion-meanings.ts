export interface SuggestionExplanation {
  whatItMeans: string;
  whatToDo: string;
  whereInAdelion: string;
}

export function explainSuggestion(text: string): SuggestionExplanation | null {
  const t = text.toLowerCase();

  if (t.includes('rtb ep') && (t.includes('throttle') || t.includes('bid rate'))) {
    return {
      whatItMeans:
        'This supply endpoint receives huge request volume but almost no bids. Auctions are running but demand is not responding — you pay infrastructure cost with little revenue.',
      whatToDo:
        'Reduce traffic to this endpoint (throttle/pause) until bid rate improves, or fix which DSPs receive its traffic.',
      whereInAdelion: 'Supply Side → Publishers → [Publisher] → RTB EPs → edit this endpoint',
    };
  }

  if (t.includes('dsp') && (t.includes('low participation') || t.includes('remove from'))) {
    return {
      whatItMeans:
        'This demand partner (DSP) is getting requests but rarely bids. It adds auction load without monetization.',
      whatToDo:
        'Disconnect this DSP from weak endpoints, or fix the integration (URL, credentials, timeouts, format match).',
      whereInAdelion: 'Demand Side → Advertisers → DSP RTB EPs → open endpoint → check DSP connections',
    };
  }

  if (t.includes('dsp') && (t.includes('zero bids') || t.includes('disconnect'))) {
    return {
      whatItMeans:
        'This DSP received significant traffic and returned zero bids — a broken or mismatched integration.',
      whatToDo:
        'Disconnect immediately from affected endpoints, then investigate with the DSP before reconnecting.',
      whereInAdelion: 'Demand Side → Advertisers → DSP RTB EPs → Demand Filters / connections',
    };
  }

  if (t.includes('block site') || (t.includes('site') && t.includes('zero bids'))) {
    return {
      whatItMeans:
        'Traffic from this site/domain generates requests but no bids — low-quality or non-monetizable inventory.',
      whatToDo:
        'Block the site on the publisher endpoint or add it to Supply Filters on the demand EP.',
      whereInAdelion: 'Supply Side → RTB EP → Supply Filters (Step 3), or Site Blocking tab per publisher',
    };
  }

  if (t.includes('block browser')) {
    return {
      whatItMeans:
        'This browser segment has a very low bid rate — buyers are not interested in this traffic.',
      whatToDo:
        'Exclude this browser in Targeting on the DSP RTB EP serving this traffic.',
      whereInAdelion: 'Demand Side → Advertisers → DSP RTB EPs → Targeting (Step 6) → Browsers',
    };
  }

  if (t.includes('block country') || t.includes('review country')) {
    return {
      whatItMeans:
        'This geo sends volume but little or no revenue — wasted auctions in that country.',
      whatToDo:
        'Remove the country from Targeting, or restrict it until performance improves.',
      whereInAdelion: 'Demand Side → Advertisers → DSP RTB EPs → Targeting (Step 6) → Countries',
    };
  }

  if (t.includes('merge') && t.includes('rtb ep')) {
    return {
      whatItMeans:
        'Too many endpoints for one publisher splits bid density — DSPs spread bids across many pipes instead of fewer strong ones.',
      whatToDo:
        'Consolidate similar endpoints (e.g. merge banner variants) to improve fill and bid rates.',
      whereInAdelion: 'Supply Side → Publishers → [Publisher] → RTB EPs',
    };
  }

  if (t.includes('disable ep') || t.includes('zero bids')) {
    return {
      whatItMeans:
        'This endpoint is active but not attracting bids — it consumes resources without returns.',
      whatToDo:
        'Deactivate or pause the endpoint until demand routing is fixed.',
      whereInAdelion: 'Supply Side → Publishers → RTB EPs → Deactivate',
    };
  }

  if (t.includes('scale') || t.includes('growth') || t.includes('top performer')) {
    return {
      whatItMeans:
        'This segment performs well on revenue, margin, or bid rate — room to grow safely.',
      whatToDo:
        'Increase traffic allocation, expand DSP exposure, or test higher bidfloors on this segment.',
      whereInAdelion: 'Reports → verify metrics → adjust caps and bidfloors on winning EPs',
    };
  }

  if (t.includes('bidfloor') || t.includes('bid floor')) {
    return {
      whatItMeans:
        'Current floor may be too high (blocking bids) or too low (leaving money on the table) for this endpoint.',
      whatToDo:
        'Adjust bidfloor per the suggested direction and monitor bid rate + revenue for 48–72 hours.',
      whereInAdelion: 'Supply Side → Publishers → RTB EPs → Limits / bidfloor settings',
    };
  }

  if (t.includes('negative profit')) {
    return {
      whatItMeans:
        'Revenue from this partner/segment does not cover costs — you lose money on each transaction.',
      whatToDo:
        'Review deal terms, margins, and whether to pause or renegotiate.',
      whereInAdelion: 'Demand Side → Advertisers → DSP RTB EPs → review deal terms',
    };
  }

  if (t.includes('pause publisher')) {
    return {
      whatItMeans:
        'Publisher sends volume but generates no revenue — supply is not monetizing.',
      whatToDo:
        'Pause the publisher relationship until integration or demand issues are resolved.',
      whereInAdelion: 'Supply Side → Publishers → [Publisher] → deactivate',
    };
  }

  return null;
}

export function explainBlockAction(
  action: 'block' | 'throttle' | 'review',
  itemType: 'site' | 'rtb_ep'
): SuggestionExplanation {
  if (action === 'block' && itemType === 'site') {
    return {
      whatItMeans: 'This site sends traffic that never gets bids — blocking stops wasted auctions.',
      whatToDo: 'Add site to block list or Supply Filters on the relevant RTB EP.',
      whereInAdelion: 'Supply Side → RTB EP → Supply Filters (Step 3)',
    };
  }
  if (action === 'throttle' && itemType === 'rtb_ep') {
    return {
      whatItMeans: 'Endpoint has volume but critically low bid rate — traffic is mostly wasted.',
      whatToDo: 'Reduce caps or pause until DSP routing is fixed.',
      whereInAdelion: 'Supply Side → Publishers → RTB EPs → Limits',
    };
  }
  if (action === 'review') {
    return {
      whatItMeans: 'Performance is weak but not catastrophic — worth investigating before hard blocks.',
      whatToDo: 'Check bidfloor, DSP mix, and targeting filters for this segment.',
      whereInAdelion: 'Reports + Demand Side → DSP RTB EP → Targeting',
    };
  }
  return {
    whatItMeans: 'Report data flagged this segment as underperforming.',
    whatToDo: 'Review metrics and apply the appropriate filter or pause.',
    whereInAdelion: 'Adelion dashboard per publisher/endpoint',
  };
}

export function explainDemandPartnerSiteBlock(
  action: 'block' | 'review',
  site: string,
  demandPartnerName: string
): SuggestionExplanation {
  if (action === 'block') {
    return {
      whatItMeans: `Site "${site}" generates impressions for demand partner "${demandPartnerName}" but does not monetize — wasted delivery on this DSP connection.`,
      whatToDo: 'Add this site to Supply Filters (Step 3) on the DSP RTB EP so this partner stops buying traffic from that domain.',
      whereInAdelion: `Demand Side → Advertisers → ${demandPartnerName.includes('DSP') ? 'DSP RTB EPs' : demandPartnerName} → Supply Filters (Step 3) → block site`,
    };
  }
  return {
    whatItMeans: `Site "${site}" has weak performance on "${demandPartnerName}" — worth reviewing before a hard block.`,
    whatToDo: 'Compare impressions vs revenue in reports, then restrict in Supply Filters if trend continues.',
    whereInAdelion: 'Demand Side → DSP RTB EPs → Supply Filters (Step 3)',
  };
}

export function explainDemandAction(action: string, field: string): SuggestionExplanation {
  const base = {
    exclude: {
      whatItMeans: `Report shows "${field}" traffic underperforms — excluding it should reduce waste.`,
      whatToDo: `Remove or uncheck these ${field.toLowerCase()} values in Targeting.`,
    },
    restrict: {
      whatItMeans: `This ${field.toLowerCase()} segment has volume but poor revenue.`,
      whatToDo: `Tighten ${field.toLowerCase()} targeting to higher-performing values only.`,
    },
    review: {
      whatItMeans: `Worth manual review — metrics are borderline for this ${field.toLowerCase()} segment.`,
      whatToDo: `Open Targeting and compare against report bid rates before changing.`,
    },
  }[action] ?? {
    whatItMeans: 'Demand-side filter change recommended from report analysis.',
    whatToDo: 'Apply the suggested targeting change and monitor for 48 hours.',
  };

  return {
    ...base,
    whereInAdelion: `Demand Side → Advertisers → DSP RTB EPs → Targeting (Step 6) → ${field}`,
  };
}
