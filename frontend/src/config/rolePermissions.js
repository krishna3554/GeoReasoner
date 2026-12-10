const rolePermissions = {
  ADMIN: [
    "/assistant",
    "/",
    "/map",
    "/incidents",
    "/damage-analysis",
    "/reports",
    "/routes",
    "/resources",
    "/protocols",
    "/users",
  ],

  INCIDENT_COMMANDER: [
    "/assistant",
    "/",
    "/map",
    "/incidents",
    "/reports",
    "/routes",
    "/resources",
    "/protocols",
  ],

  RESPONSE_TEAM: [
    "/assistant",
    "/",
    "/map",
    "/incidents",
    "/routes",
    "/resources",
  ],

  ANALYST: [
    "/assistant",
    "/",
    "/map",
    "/damage-analysis",
    "/reports",
  ],

  VIEWER: [
    "/assistant",
    "/",
    "/map",
    "/reports",
  ],
};

export default rolePermissions;
