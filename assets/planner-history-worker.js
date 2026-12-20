'use strict';
importScripts('planner-history.js' + self.location.search);
let activities = [];
self.onmessage = ({ data }) => {
  if (data.activities) activities = data.activities;
  if (data.view) self.postMessage({ id: data.id, cells: PlannerHistory.density(activities, data.view) });
};
